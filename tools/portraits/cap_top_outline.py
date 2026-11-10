#!/usr/bin/env python3
"""Close a sticker's white outline where the sheet cut it flat at the top.

    python3 tools/portraits/cap_top_outline.py <in.png> <out.png>

132 of 426 portraits (2026-11-10) came out of the sticker sheets with the top
of the outline sliced off in a straight line (Isak was Anton's example). A
circle is fitted to the outline's edges in the first rows and the missing cap
is drawn above the image, white and anti-aliased. Prints the rows added, or
None when the top was not cut (fewer than 25 opaque pixels on the first row)
or the fit is implausible. Run it on new imports whose top row is cut.
"""
import sys, numpy as np
from PIL import Image
def fix(src, dst, pad=14, rows=10):
    im=np.array(Image.open(src).convert('RGBA')).astype(np.float64); h,w,_=im.shape
    a=im[...,3]>40
    if a[0].sum()<25: return None
    pts=[]
    for r in range(rows):
        xs=np.where(a[r])[0]
        if len(xs)==0: continue
        # outermost run containing the top run's centre
        pts += [(xs.min(), r), (xs.max(), r)]
    P=np.array(pts,float); x,y=P[:,0],P[:,1]
    A=np.c_[2*x,2*y,np.ones(len(x))]; b=x*x+y*y
    cx,cy,c=np.linalg.lstsq(A,b,rcond=None)[0]; R=np.sqrt(c+cx*cx+cy*cy)
    top=cy-R  # apex row in original coords (negative = above the image)
    need=int(np.ceil(max(0,-top)))+1
    if need>pad*3 or R>w: return None
    out=np.zeros((h+need,w,4)); out[need:]=im
    Y,X=np.mgrid[0:need,0:w]
    d=np.sqrt((X-cx)**2+((Y-need)-cy)**2)
    cov=np.clip(R-d+0.5,0,1)  # anti-aliased disk
    out[:need,:,:3]=255; out[:need,:,3]=cov*255
    Image.fromarray(out.astype(np.uint8)).save(dst)
    return need
if __name__=='__main__':
    print(fix(sys.argv[1], sys.argv[2]))
