"""示例代码：多波段遥感影像的按窗口读取。"""
import rasterio
from rasterio.windows import Window

with rasterio.open("multiband.tif") as src:
    bands = src.read([4, 3, 2], window=Window(0, 0, 512, 512))
    print(src.crs, src.width, src.height)
    print(bands.shape)
