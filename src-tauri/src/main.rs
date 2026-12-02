#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::{collections::HashMap, fs, io::{Read, Seek, SeekFrom, Write}, net::{TcpStream, ToSocketAddrs}, path::{Path, PathBuf}, sync::{Arc, Mutex, atomic::{AtomicBool, AtomicU64, Ordering}}, time::Duration};
use base64::{engine::general_purpose::STANDARD_NO_PAD, Engine};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use ssh2::{Session, Sftp};
use tauri::{Manager, State};

type Result<T> = std::result::Result<T, String>;
const MAX_READ: usize = 4 * 1024 * 1024;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Profile { id: String, name: String, host: String, port: u16, username: String, auth: String, key_path: String, start_path: String }
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Login { profile: Profile, password: Option<String>, passphrase: Option<String>, fingerprint: String }
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Probe { fingerprint: String, known_fingerprint: Option<String> }
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Entry { name: String, path: String, size: u64, modified: u64, is_dir: bool, is_link: bool }
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Connection { id: String, home: String }
struct Remote { _session: Session, sftp: Sftp, files: HashMap<String, ssh2::File>, file_generation: u64, directory: Option<(u64, ssh2::File)> }
struct Active { directory_generation: AtomicU64, remote: Mutex<Remote>, generation: AtomicU64, bytes: AtomicU64, closed: AtomicBool }
#[derive(Default)]
struct AppState { sessions: Mutex<HashMap<String, Arc<Active>>>, downloads: Mutex<HashMap<String, Arc<AtomicBool>>> }

fn err(e: impl std::fmt::Display) -> String { e.to_string() }
fn store_path(app: &tauri::AppHandle, name: &str) -> Result<PathBuf> {
    let p = app.path().app_config_dir().map_err(err)?; fs::create_dir_all(&p).map_err(err)?; Ok(p.join(name))
}
fn load_json<T: serde::de::DeserializeOwned + Default>(p: &Path) -> Result<T> {
    if !p.exists() { return Ok(T::default()); }
    serde_json::from_slice(&fs::read(p).map_err(err)?).map_err(err)
}
fn save_json<T: Serialize>(p: &Path, value: &T) -> Result<()> {
    let tmp = p.with_extension("tmp"); fs::write(&tmp, serde_json::to_vec_pretty(value).map_err(err)?).map_err(err)?;
    fs::rename(tmp, p).map_err(err)
}
fn host_id(p: &Profile) -> String { format!("[{}]:{}", p.host.trim().to_lowercase(), p.port) }
fn handshake(host: &str, port: u16) -> Result<Session> {
    if host.trim().is_empty() || port == 0 { return Err("主机或端口无效".into()); }
    let addrs = (host.trim(), port).to_socket_addrs().map_err(err)?;
    let mut stream = None;
    for addr in addrs.take(4) { if let Ok(s) = TcpStream::connect_timeout(&addr, Duration::from_secs(10)) { stream = Some(s); break; } }
    let tcp = stream.ok_or("无法连接服务器，请检查地址、端口和网络")?;
    tcp.set_read_timeout(Some(Duration::from_secs(20))).map_err(err)?;
    tcp.set_write_timeout(Some(Duration::from_secs(20))).map_err(err)?;
    let mut session = Session::new().map_err(err)?; session.set_tcp_stream(tcp); session.set_timeout(20_000); session.handshake().map_err(err)?; Ok(session)
}
fn fingerprint(session: &Session) -> Result<String> {
    let (key, _) = session.host_key().ok_or("服务器未提供主机密钥")?;
    Ok(format!("SHA256:{}", STANDARD_NO_PAD.encode(Sha256::digest(key))))
}
fn get_active(state: &State<'_, AppState>, id: &str) -> Result<Arc<Active>> {
    state.sessions.lock().map_err(err)?.get(id).cloned().ok_or("连接已断开，请重新连接".into())
}
fn current(active: &Active, generation: u64) -> Result<()> {
    if active.closed.load(Ordering::SeqCst) || active.generation.load(Ordering::SeqCst) != generation { Err("请求已取消".into()) } else { Ok(()) }
}
async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(err)?
}

#[tauri::command]
fn load_profiles(app: tauri::AppHandle) -> Result<Vec<Profile>> { load_json(&store_path(&app, "profiles.json")?) }
#[tauri::command]
fn save_profiles(app: tauri::AppHandle, profiles: Vec<Profile>) -> Result<()> { save_json(&store_path(&app, "profiles.json")?, &profiles) }
#[tauri::command]
async fn probe_host(app: tauri::AppHandle, profile: Profile) -> Result<Probe> {
    blocking(move || {
        let session = handshake(&profile.host, profile.port)?;
        let known: HashMap<String, String> = load_json(&store_path(&app, "known-hosts.json")?)?;
        Ok(Probe { fingerprint: fingerprint(&session)?, known_fingerprint: known.get(&host_id(&profile)).cloned() })
    }).await
}
#[tauri::command]
async fn connect(app: tauri::AppHandle, state: State<'_, AppState>, login: Login) -> Result<Connection> {
    let (remote, home) = blocking(move || {
        let p = &login.profile;
        let session = handshake(&p.host, p.port)?;
        if fingerprint(&session)? != login.fingerprint { return Err("主机密钥已变化，请重新验证后连接".into()); }
        let known_path = store_path(&app, "known-hosts.json")?;
        let mut known: HashMap<String, String> = load_json(&known_path)?;
        if let Some(previous) = known.get(&host_id(p)) { if previous != &login.fingerprint { return Err("主机密钥与保存的记录不一致。请核实服务器身份后在配置文件中移除旧记录。".into()); } }
        match p.auth.as_str() {
            "key" => session.userauth_pubkey_file(&p.username, None, Path::new(&p.key_path), login.passphrase.as_deref().filter(|s| !s.is_empty())).map_err(err)?,
            "agent" => session.userauth_agent(&p.username).map_err(err)?,
            _ => session.userauth_password(&p.username, login.password.as_deref().unwrap_or("")).map_err(err)?,
        }
        if !session.authenticated() { return Err("身份验证失败".into()); }
        let sftp = session.sftp().map_err(err)?;
        let home = sftp.realpath(Path::new(".")).map_err(err)?.to_string_lossy().to_string();
        known.insert(host_id(p), login.fingerprint); save_json(&known_path, &known)?;
        Ok((Remote { _session: session, sftp, files: HashMap::new(), file_generation: 0, directory: None }, home))
    }).await?;
    let id = uuid::Uuid::new_v4().to_string();
    state.sessions.lock().map_err(err)?.insert(id.clone(), Arc::new(Active { directory_generation: AtomicU64::new(0), remote: Mutex::new(remote), generation: AtomicU64::new(0), bytes: AtomicU64::new(0), closed: AtomicBool::new(false) }));
    Ok(Connection { id, home })
}
#[tauri::command]
fn disconnect(state: State<'_, AppState>, id: String) -> Result<()> {
    if let Some(active) = state.sessions.lock().map_err(err)?.remove(&id) { active.closed.store(true, Ordering::SeqCst); }
    Ok(())
}
#[tauri::command]
fn set_generation(state: State<'_, AppState>, id: String, generation: u64) -> Result<()> {
    get_active(&state, &id)?.generation.store(generation, Ordering::SeqCst); Ok(())
}
#[tauri::command]
fn transfer_bytes(state: State<'_, AppState>, id: String) -> Result<u64> { Ok(get_active(&state, &id)?.bytes.load(Ordering::Relaxed)) }
#[derive(Serialize)]
struct DirectoryPage { entries: Vec<Entry>, done: bool }

#[tauri::command]
async fn close_dir(state: State<'_, AppState>, id: String, generation: u64) -> Result<()> {
    let active = get_active(&state, &id)?;
    active.directory_generation.fetch_max(generation + 1, Ordering::SeqCst);
    blocking(move || {
        let mut remote = active.remote.lock().map_err(err)?;
        if remote.directory.as_ref().map(|(g, _)| *g) == Some(generation) { remote.directory.take(); }
        Ok(())
    }).await
}
#[tauri::command]
async fn list_dir(state: State<'_, AppState>, id: String, path: String, generation: u64, first: bool) -> Result<DirectoryPage> {
    let active = get_active(&state, &id)?;
    if first { active.directory_generation.fetch_max(generation, Ordering::SeqCst); }
    blocking(move || read_directory(&active, &path, generation, first)).await
}
fn read_directory(active: &Active, path: &str, generation: u64, first: bool) -> Result<DirectoryPage> {
        let mut remote = active.remote.lock().map_err(err)?;
        if active.closed.load(Ordering::SeqCst) { return Err("连接已断开".into()); }
        let is_current = || active.directory_generation.load(Ordering::SeqCst) == generation && !active.closed.load(Ordering::SeqCst);
        if !is_current() { return Err("目录读取已取消".into()); }
        let mut dir = if first {
            remote.directory.take();
            remote.sftp.opendir(Path::new(&path)).map_err(err)?
        } else {
            match remote.directory.take() {
                Some((g, handle)) if g == generation => handle,
                _ => return Err("目录游标已关闭，请刷新".into())
            }
        };
        let mut entries = Vec::new();
        loop {
            if !is_current() { return Err("目录读取已取消".into()); }
            if entries.len() == 100 {
                remote.directory = Some((generation, dir));
                return Ok(DirectoryPage { entries, done: false });
            }
            match dir.readdir() {
                Ok((name, mut stat)) => {
                    let name = name.to_string_lossy().to_string();
                    if name == "." || name == ".." { continue; }
                    let full = format!("{}/{}", path.trim_end_matches('/'), name);
                    let is_link = stat.perm.map(|p| p & 0o170000 == 0o120000).unwrap_or(false);
                    if is_link { if let Ok(target) = remote.sftp.stat(Path::new(&full)) { stat = target; } }
                    entries.push(Entry { name, path: full, size: stat.size.unwrap_or(0), modified: stat.mtime.unwrap_or(0), is_dir: stat.is_dir(), is_link });
                }
                Err(e) if e.code() == ssh2::ErrorCode::Session(-16) => break,
                Err(e) => return Err(err(e)),
            }
        }
        Ok(DirectoryPage { entries, done: true })
}
#[cfg(test)]
mod directory_tests {
    use super::*;
    use std::collections::HashSet;
    use std::io::{BufRead, BufReader};
    use std::process::{Command, Stdio};
    use std::time::Instant;

    #[test]
    fn paged_loopback_sftp() {
        let script = Path::new(env!("CARGO_MANIFEST_DIR")).join("../scripts/native-smoke.cjs");
        let mut server = Command::new("node").arg(script).arg("--serve")
            .stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
        let port: u16 = BufReader::new(server.stdout.take().unwrap()).lines()
            .next().unwrap().unwrap().parse().unwrap();
        let session = handshake("127.0.0.1", port).unwrap();
        session.userauth_password("viewer", "fixture-only").unwrap();
        let sftp = session.sftp().unwrap();
        let remote = Remote { _session: session, sftp, files: HashMap::new(), file_generation: 0, directory: None };
        let active = Active { directory_generation: AtomicU64::new(1), remote: Mutex::new(remote),
            generation: AtomicU64::new(0), bytes: AtomicU64::new(0), closed: AtomicBool::new(false) };
        let start = Instant::now();
        let mut page = read_directory(&active, "/photos", 1, true).unwrap();
        println!("SFTP first 100 entries: {:?}", start.elapsed());
        assert_eq!(page.entries.len(), 100);
        let mut names = HashSet::new();
        loop {
            for entry in page.entries { assert!(names.insert(entry.name)); }
            if page.done { break; }
            page = read_directory(&active, "/photos", 1, false).unwrap();
        }
        println!("SFTP complete directory: {:?}", start.elapsed());
        assert_eq!(names.len(), 50_000);
        for i in 0..50_000 { assert!(names.contains(&format!("frame-{i:05}.jpg"))); }
        assert!(active.remote.lock().unwrap().directory.is_none());
        drop(active);
        drop(server.stdin.take());
        assert!(server.wait().unwrap().success());
    }
}
#[tauri::command]
async fn stat_file(state: State<'_, AppState>, id: String, path: String) -> Result<Entry> {
    let active = get_active(&state, &id)?;
    blocking(move || {
        let remote = active.remote.lock().map_err(err)?;
        let st = remote.sftp.stat(Path::new(&path)).map_err(err)?;
        Ok(Entry { name: path.rsplit('/').next().unwrap_or("").into(), path, size: st.size.unwrap_or(0), modified: st.mtime.unwrap_or(0), is_dir: st.is_dir(), is_link: st.perm.map(|p| p & 0o170000 == 0o120000).unwrap_or(false) })
    }).await
}
#[tauri::command]
async fn read_range(state: State<'_, AppState>, id: String, path: String, offset: u64, length: usize, generation: u64) -> Result<tauri::ipc::Response> {
    if length > MAX_READ { return Err("单次读取不能超过 4 MiB".into()); }
    let active = get_active(&state, &id)?;
    blocking(move || {
        current(&active, generation)?;
        let mut remote = active.remote.lock().map_err(err)?; current(&active, generation)?;
        if remote.file_generation != generation { remote.files.clear(); remote.file_generation = generation; }
        if !remote.files.contains_key(&path) {
            if remote.files.len() >= 8 { remote.files.clear(); }
            let file = remote.sftp.open(Path::new(&path)).map_err(err)?; remote.files.insert(path.clone(), file);
        }
        let file = remote.files.get_mut(&path).ok_or("无法打开文件")?;
        file.seek(SeekFrom::Start(offset)).map_err(err)?;
        let mut data = vec![0; length]; let mut count = 0;
        while count < length {
            current(&active, generation)?;
            let n = file.read(&mut data[count..(count + 128 * 1024).min(length)]).map_err(err)?;
            if n == 0 { break; }
            count += n; active.bytes.fetch_add(n as u64, Ordering::Relaxed);
        }
        data.truncate(count); Ok(tauri::ipc::Response::new(data))
    }).await
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Progress { token: String, transferred: u64, total: u64 }
#[tauri::command]
fn cancel_download(state: State<'_, AppState>, token: String) -> Result<()> {
    if let Some(flag) = state.downloads.lock().map_err(err)?.get(&token) { flag.store(true, Ordering::SeqCst); } Ok(())
}
#[tauri::command]
async fn download_file(app: tauri::AppHandle, state: State<'_, AppState>, id: String, path: String, destination: String, token: String) -> Result<()> {
    use tauri::Emitter;
    let active = get_active(&state, &id)?;
    let cancel = Arc::new(AtomicBool::new(false));
    state.downloads.lock().map_err(err)?.insert(token.clone(), cancel.clone());
    let token_copy = token.clone();
    let result = blocking(move || {
        // Write beside the destination, publish only after a complete transfer.
        let dest = PathBuf::from(destination); let temp = dest.with_extension(format!("{}.part", uuid::Uuid::new_v4()));
        let result = (|| {
            let mut out = fs::OpenOptions::new().write(true).create_new(true).open(&temp).map_err(err)?;
            let (mut file, total) = {
                let remote = active.remote.lock().map_err(err)?;
                let mut file = remote.sftp.open(Path::new(&path)).map_err(err)?;
                let total = file.stat().map_err(err)?.size.unwrap_or(0); (file, total)
            };
            let mut offset = 0; let mut buffer = vec![0; 256 * 1024];
            loop {
                if cancel.load(Ordering::SeqCst) || active.closed.load(Ordering::SeqCst) { return Err("下载已取消".into()); }
                let n = {
                    let _guard = active.remote.lock().map_err(err)?;
                    file.read(&mut buffer).map_err(err)?
                };
                if n == 0 { break; }
                out.write_all(&buffer[..n]).map_err(err)?; offset += n as u64;
                active.bytes.fetch_add(n as u64, Ordering::Relaxed);
                let _ = app.emit("download-progress", Progress { token: token.clone(), transferred: offset, total });
            }
            if offset != total { return Err("文件大小发生变化，下载未完成，请重试".into()); }
            out.sync_all().map_err(err)?; drop(out); fs::rename(&temp, &dest).map_err(err)
        })();
        if result.is_err() { let _ = fs::remove_file(&temp); } result
    }).await;
    state.downloads.lock().map_err(err)?.remove(&token_copy); result
}

fn main() {
    tauri::Builder::default().plugin(tauri_plugin_dialog::init()).manage(AppState::default())
        .invoke_handler(tauri::generate_handler![load_profiles, save_profiles, probe_host, connect, disconnect, list_dir, close_dir, stat_file, set_generation, transfer_bytes, read_range, download_file, cancel_download])
        .run(tauri::generate_context!()).expect("Remote Lens failed to start");
}
