"""Generate original PWA icons using only Python's standard library."""
import math
from pathlib import Path
import struct
import zlib

def chunk(kind, data):
    return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data) & 0xffffffff)

def leaf(x, y, cx, cy, angle, rx, ry):
    a=math.radians(angle)
    xx=(x-cx)*math.cos(a)+(y-cy)*math.sin(a)
    yy=-(x-cx)*math.sin(a)+(y-cy)*math.cos(a)
    return (xx/rx)**2+(yy/ry)**2 < 1

target=Path(__file__).resolve().parent.parent/'public'
for size in (192,512):
    pixels=bytearray()
    for py in range(size):
        pixels.append(0)
        for px in range(size):
            x,y=(px+.5)*512/size,(py+.5)*512/size
            c=(23,103,92)
            if abs(x-256)<12 and 215<y<380: c=(255,248,223)
            if leaf(x,y,204,223,40,75,42): c=(181,217,173)
            if leaf(x,y,315,181,-40,77,43): c=(240,214,156)
            if 165<x<347 and abs(y-382)<8: c=(255,248,223)
            pixels.extend(c)
    png=b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',size,size,8,2,0,0,0))+chunk(b'IDAT',zlib.compress(bytes(pixels),9))+chunk(b'IEND',b'')
    (target/f'icon-{size}.png').write_bytes(png)
    print(f'generated icon-{size}.png')
