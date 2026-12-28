#!/usr/bin/env python3
"""Offline source-vector paint evidence for a strict static opaque PDF subset.

Uses pypdf to parse actual operators and PyMuPDF to inspect paths / render an
in-memory diagnostic color-ID copy. No raw art, path geometry, metadata text,
PDF copy or raster output is written. Colors are authored paint values, NOT
measured inks or automatically approved printing forms. Excluded PDF features
are reported instead of guessing. PDF is not currently a constructor input.
Requires pypdf, PyMuPDF, NumPy.
"""
from __future__ import annotations
import argparse
import collections
import itertools
import io
import json
import math
import copy
import re
import subprocess
import xml.etree.ElementTree as ET
from pathlib import Path
import numpy as np
import fitz
import pypdf
from pypdf.generic import FloatObject, NameObject

MAX_PDF=20*1024*1024
MAX_OPERATORS=100_000
MAX_PAINTS=32
Color=tuple[str,tuple[float,...]]
DEFAULT=("g",(0.,))
DIRECT={b"k":("k",4),b"K":("k",4),b"rg":("rg",3),b"RG":("rg",3),b"g":("g",1),b"G":("g",1)}
STROKE={b"K",b"RG",b"G"}
FILLS={b"f",b"F",b"f*",b"B",b"B*",b"b",b"b*"}
LINES={b"S",b"s",b"B",b"B*",b"b",b"b*"}
PAINT=FILLS|LINES
SAFE=PAINT|set(DIRECT)|{b"q",b"Q",b"cm",b"w",b"J",b"j",b"M",b"d",b"ri",b"i",b"m",b"l",b"c",b"v",b"y",b"h",b"re",b"n",b"W",b"W*",b"gs",b"BMC",b"BDC",b"EMC",b"MP",b"DP"}

def roundv(x,n=6):return round(float(x),n)
def fail(reason):raise ValueError(reason)
def state_identity(ref):
    return (getattr(ref,"idnum",None),getattr(ref,"generation",None)) if getattr(ref,"idnum",None) is not None else None

def safety(reader,pg,ops):
    resources=pg.get("/Resources",{})
    reasons=[]
    if any(k in resources for k in ("/Pattern","/Shading","/XObject","/ColorSpace","/Font")):
        reasons.append("resource graph outside static direct-paint subset")
    if pg.get("/Group") is not None:reasons.append("transparency/group semantics")
    if pg.get("/Annots"):reasons.append("annotations may paint")
    unknown=sorted({op.decode("ascii",errors="replace") for _,op in ops if op not in SAFE})
    if unknown:reasons.append("unsupported operators: "+",".join(unknown))
    gs=resources.get("/ExtGState",{})
    for k,obj in gs.items():
        state=obj.get_object(); allowed={"/Type","/RI","/op","/OP","/OPM","/ca","/CA","/BM","/SMask"}
        if any(str(x) not in allowed for x in state):reasons.append("unsupported graphics-state effect");continue
        if any(bool(getattr(state.get(k,False),"value",state.get(k,False))) for k in ("/op","/OP")) or int(state.get("/OPM",0))!=0:
            reasons.append("physical overprint enabled")
        if float(state.get("/ca",1))!=1 or float(state.get("/CA",1))!=1:reasons.append("non-opaque graphics state")
        if state.get("/BM","/Normal")!="/Normal" or state.get("/SMask","/None")!="/None":reasons.append("blend/soft mask")
    for args,op in ops:
        if op==b"gs" and (len(args)!=1 or args[0] not in gs):reasons.append("unresolved graphics state")
        if op==b"BDC" and args and args[0]=="/OC":
            # Accept a simple explicitly visible OCG only; never count a
            # hidden layer or optional-content expression. Visibility is
            # independently corroborated in the diagnostic render.
            if len(args)!=2 or not isinstance(args[1],NameObject):reasons.append("unresolved optional layer");continue
            props=resources.get("/Properties",{})
            ref=props.raw_get(args[1]) if args[1] in props else None
            if ref is None or ref.get_object().get("/Type")!="/OCG":reasons.append("unsupported optional layer");continue
            root=reader.trailer["/Root"]; oc=root.get("/OCProperties",{}); cfg=oc.get("/D",{})
            if cfg.get("/AS") or cfg.get("/BaseState","/ON")!="/ON" or not any(state_identity(x)==state_identity(ref) and state_identity(ref) is not None for x in cfg.get("/ON",[])) or any(state_identity(x)==state_identity(ref) for x in cfg.get("/OFF",[])):
                reasons.append("optional layer not explicitly visible in simple default configuration")
    return sorted(set(reasons))

def direct_key(args,op):
    code,n=DIRECT[op]
    if len(args)!=n:fail("invalid color operand count")
    values=tuple(roundv(v) for v in args)
    if any(not np.isfinite(x) or not 0<=x<=1 for x in values):fail("invalid direct color")
    return code,values

def sequence(ops):
    fill=stroke=DEFAULT
    stack=[]; paints=[]
    for args,op in ops:
        if op in DIRECT:
            c=direct_key(args,op)
            if op in STROKE:stroke=c
            else:fill=c
        elif op==b"q":stack.append((fill,stroke))
        elif op==b"Q":
            if not stack:fail("unbalanced graphics state")
            fill,stroke=stack.pop()
        elif op in PAINT:
            paints.append((fill if op in FILLS else None,stroke if op in LINES else None))
    if stack:fail("unbalanced graphics state")
    return paints

def fmt(c:Color):
    return {"space":{"g":"DeviceGray","rg":"DeviceRGB","k":"DeviceCMYK"}[c[0]],"values":list(c[1])}

def identifiers(keys):
    # Well separated exact DeviceRGB color IDs (diagnostic copy only).
    values=[24,94,164,234]
    colors=list(itertools.product(values,repeat=3))
    if len(keys)>min(len(colors),MAX_PAINTS):fail("too many authored paint identities")
    return dict(zip(keys,colors))

def color_id_render(reader,page_index,ops,keys,side):
    if not 128<=side<=2048:fail("invalid render side")
    writer=pypdf.PdfWriter(clone_from=reader); pg=writer.pages[page_index]
    colors=identifiers(keys)
    def color_args(key,op):
        rgb=colors[key];return ([FloatObject(x/255) for x in rgb],b"RG" if op in STROKE else b"rg")
    new=[]
    # Default DeviceGray black painted before explicit declarations.
    # Only inject default when actually observed in painted path states.
    if DEFAULT in colors:new.extend([color_args(DEFAULT,b"g"),color_args(DEFAULT,b"G")])
    for args,op in ops:
        if op in DIRECT:
            key=direct_key(args,op)
            if key not in colors:
                # A declaration not used by a paint cannot affect visibility;
                # retain it as original rather than inventing a visible ID.
                new.append((args,op))
            else:new.append(color_args(key,op))
        else:new.append((args,op))
    stream=pg.get_contents();stream.operations=new;pg.replace_contents(stream)
    # Force direct DeviceRGB diagnostic IDs to avoid output-intent transforms.
    # Original PDF is untouched, including its profiles.
    root=writer.root_object
    if "/OutputIntents" in root:del root[NameObject("/OutputIntents")]
    buf=io.BytesIO();writer.write(buf)
    with fitz.open(stream=buf.getvalue(),filetype="pdf") as doc:
        page=doc[page_index];r=page.rect
        scale=side/max(r.width,r.height)
        pix=page.get_pixmap(matrix=fitz.Matrix(scale,scale),alpha=True,annots=False)
        a=np.frombuffer(pix.samples,dtype=np.uint8).reshape(pix.height,pix.width,pix.n)
        if pix.n!=4:fail("unexpected diagnostic pixel layout")
        opaque=a[...,3]==255; partial=(a[...,3]>0)&~opaque
        counts={key:0 for key in keys}
        assigned=np.zeros(opaque.shape,bool)
        # Exact IDs only. AA disabled in this isolated script/process.
        for key,c in colors.items():
            mask=opaque & np.all(a[...,:3]==c,axis=-1)
            counts[key]=int(mask.sum());assigned|=mask
        return {"dimensions_wh":[pix.width,pix.height],"opaque_pixels":int(opaque.sum()),
                "partial_alpha_pixels":int(partial.sum()),"unknown_opaque_pixels":int((opaque&~assigned).sum()),
                "count_by_color":counts}

def raster_alias_diagnostics(path,page_index):
    """Same renderer/profile, with/without edge antialiasing. Exact five-pixel
    runs of non-hard colors are not necessarily independent authored paints."""
    results=[]
    for side in (512,1024,2048):
        variants={}
        for aa in (0,8):
            fitz.TOOLS.set_aa_level(aa)
            with fitz.open(path) as doc:
                page=doc[page_index];r=page.rect;k=side/max(r.width,r.height)
                pix=page.get_pixmap(matrix=fitz.Matrix(k,k),alpha=True,annots=False)
                a=np.frombuffer(pix.samples,dtype=np.uint8).reshape((pix.height,pix.width,pix.n))
                if pix.n!=4:fail("unexpected raster pixel layout")
                # Only opaque pixels: no need to unpremultiply, hidden RGB
                # ignored entirely.
                rgba=a.astype(np.int32);op=rgba[...,3]==255
                code=rgba[...,0]*65536+rgba[...,1]*256+rgba[...,2]
                variants[aa]=(code,op,np.unique(code[op]))
        code,op,colors=variants[8];hard=variants[0][2]
        other=(~np.isin(code,hard))&op
        exact=op.copy()
        for dy in (-1,0,1):
            for dx in (-1,0,1):
                if dx or dy:exact &= (np.roll(code,(dy,dx),axis=(0,1))==code)&np.roll(op,(dy,dx),axis=(0,1))
        exact[[0,-1],:]=False;exact[:,[0,-1]]=False
        line=np.zeros_like(op)
        for dy,dx in ((0,1),(1,0),(1,1),(1,-1)):
            same=op.copy()
            for t in (-2,-1,1,2):
                same&=(np.roll(code,(dy*t,dx*t),axis=(0,1))==code)&np.roll(op,(dy*t,dx*t),axis=(0,1))
            line|=same
        if min(code.shape)>4:
            line[[0,1,-1,-2],:]=False;line[:,[0,1,-1,-2]]=False
        else:line[:]=False
        results.append({"side":side,"no_aa_unique_opaque_srgb_hex":["#%06x"%v for v in hard],
                        "aa_unique_opaque_colors":len(colors),"aa_nonnative_opaque_pixels":int(other.sum()),
                        "aa_nonnative_exact_3x3_pixels":int((other&exact).sum()),
                        "aa_nonnative_exact_3x3_colors":len(np.unique(code[other&exact])),
                        "aa_nonnative_exact_5line_pixels":int((other&line).sum()),
                        "aa_nonnative_exact_5line_colors":len(np.unique(code[other&line]))})
    return results

def evaluate(path,page_index):
    if path.stat().st_size>MAX_PDF:fail("oversized PDF")
    reader=pypdf.PdfReader(path)
    if reader.is_encrypted:fail("encrypted PDF")
    if not 0<=page_index<len(reader.pages):fail("invalid page")
    pg=reader.pages[page_index]
    ops=pg.get_contents().operations
    if len(ops)>MAX_OPERATORS:fail("too many PDF operations")
    reasons=safety(reader,pg,ops)
    report={"schemaVersion":1,"provenance":"authored-vector-paint-diagnostic-not-physical-ink",
      "pages":len(reader.pages),"page_index":page_index,"operator_counts":dict(collections.Counter(o.decode("ascii",errors="replace") for _,o in ops)),
      "exclusions":reasons,"simple_opaque_path_candidate":not reasons}
    with fitz.open(path) as doc:
        page=doc[page_index];r=page.rect
        draw=page.get_drawings(extended=True);paint_draw=[d for d in draw if d.get("type") in ("f","s","fs")]
        report.update({"source_dimensions_points_wh":[roundv(r.width,3),roundv(r.height,3)],
          "source_images":len(page.get_images(full=True)),"source_text_characters":len(page.get_text()),
          "path_types":dict(collections.Counter(d["type"] for d in draw)),
          "all_original_fill_opacities":sorted({roundv(d["fill_opacity"]) for d in paint_draw if d.get("fill_opacity") is not None}),
          "all_original_stroke_opacities":sorted({roundv(d["stroke_opacity"]) for d in paint_draw if d.get("stroke_opacity") is not None})})
        if report["source_images"] or report["source_text_characters"]: reasons.append("rendered image/text content")
        if reasons:report["simple_opaque_path_candidate"]=False;return report
        paints=sequence(ops)
        if len(paints)!=len(paint_draw):reasons.append("direct operator / renderer path count mismatch");report["simple_opaque_path_candidate"]=False;return report
        keys=list(dict.fromkeys(c for pair in paints for c in pair if c is not None))
        orig=collections.defaultdict(list); cnt=collections.defaultdict(lambda:[0,0])
        for (f,s),d in zip(paints,paint_draw):
            for i,(key,k) in enumerate(((f,"fill"),(s,"color"))):
                if key is None:continue
                if d.get(k) is None:reasons.append("direct operator / renderer paint identity mismatch");report["simple_opaque_path_candidate"]=False;return report
                orig[key].append(tuple(roundv(v) for v in d[k]));cnt[key][i]+=1
        # A first explicitly page-filling rectangle is only a possible
        # backdrop; stroke/fill may still be intentional printable art.
        first=paint_draw[0] if paint_draw else None
        backdrop=[]
        if first and first.get("fill") is not None and len(first["items"])==1 and first["items"][0][0]=="re":
            rect=first["rect"]
            coverage=(rect&r).get_area()/r.get_area()
            # Must be first, axis-aligned near full page (~95%), and use
            # colors never painted anywhere else. Role still hypothetical.
            if coverage>=.95:
                backdrop=[k for k in paints[0] if k is not None and sum(cnt[k])==1]
                report["first_page_rectangle_hypothesis"]={"page_bbox_coverage_pct":roundv(coverage*100,3),
                  "exclusive_authored_paints":[fmt(c) for c in backdrop],
                  "only_if_confirmed_nonprinting_or_matches_fabric":True}
        fitz.TOOLS.set_aa_level(0)
        rendered=[color_id_render(reader,page_index,ops,keys,s) for s in (1024,2048)]
        if any(a["unknown_opaque_pixels"] or a["partial_alpha_pixels"] for a in rendered):
            reasons.append("color-ID render did not resolve every opaque pixel exactly")
        report["id_render_stats"]=[{k:v for k,v in a.items() if k!="count_by_color"} for a in rendered]
        report["authored_paints"]=[]
        for c in keys:
            visible=[a["count_by_color"][c] for a in rendered]
            # Zero at bounded resolution does NOT establish occlusion; proof
            # of positive visible pixels is strong, no visibility is unknown.
            report["authored_paints"].append({**fmt(c),"fill_commands":cnt[c][0],"stroke_commands":cnt[c][1],
                "original_renderer_rgb_float":sorted(set(orig[c])),
                "visible_id_pixels":visible,"positive_visibility":any(visible),
                "only_first_rect":c in backdrop})
        visible=[c for c in keys if any(a["count_by_color"][c] for a in rendered)]
        report["hypothesis_including_all_visible_paints"]=[fmt(c) for c in visible]
        report["hypothesis_if_backdrop_excluded"]=[fmt(c) for c in visible if c not in backdrop]
        report["simple_opaque_path_candidate"]=not reasons
        if not reasons:report["same_renderer_antialias_diagnostic"]=raster_alias_diagnostics(path,page_index)
        report["warning"]="No physical ink count, color-book identity, design intent, clipping in configured composition, or print-stack validation follows solely from authored colors."
    return report

# Strict static SVG subset. This is diagnostic only, never an upload sanitizer.
SVG_NS="http://www.w3.org/2000/svg"
MAX_SVG=2*1024*1024
MAX_SVG_ELEMENTS=5000
MAX_SVG_PARAMS=100_000
SVG_SHAPES={"path","rect","circle","ellipse","polygon","polyline","line"}
SVG_CONTAINER={"svg","g"}
SVG_TAGS=SVG_SHAPES|SVG_CONTAINER|{"title","desc"}
PRESENT={"fill","stroke","stroke-width","fill-rule","stroke-linecap","stroke-linejoin",
         "stroke-miterlimit","stroke-dasharray","stroke-dashoffset","opacity","fill-opacity","stroke-opacity",
         "display","visibility","transform"}
GEOMETRY={"svg":{"x","y","width","height","viewBox","preserveAspectRatio"},"g":set(),
          "path":{"d"},"rect":{"x","y","width","height","rx","ry"},"circle":{"cx","cy","r"},
          "ellipse":{"cx","cy","rx","ry"},"polygon":{"points"},"polyline":{"points"},
          "line":{"x1","y1","x2","y2"},"title":set(),"desc":set()}
NUMBER=r"[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?"
NUM_RX=re.compile(NUMBER)
LIST_SEP=re.compile(r"[\s,]*")
LENGTH_RX=re.compile(rf"({NUMBER})(px|pt|pc|mm|cm|in)?\Z")
UNIT={"":1,"px":1,"pt":96/72,"pc":16,"mm":96/25.4,"cm":96/2.54,"in":96}
NAMED={"black":(0,0,0),"white":(255,255,255),"red":(255,0,0),"green":(0,128,0),"blue":(0,0,255),
       "yellow":(255,255,0),"lime":(0,255,0),"cyan":(0,255,255),"aqua":(0,255,255),
       "magenta":(255,0,255),"fuchsia":(255,0,255),"gray":(128,128,128),"grey":(128,128,128),
       "navy":(0,0,128),"teal":(0,128,128),"purple":(128,0,128),"maroon":(128,0,0),
       "olive":(128,128,0),"silver":(192,192,192),"orange":(255,165,0)}
ET.register_namespace("",SVG_NS)

def svg_tag(elem):
    if not isinstance(elem.tag,str) or not elem.tag.startswith("{"+SVG_NS+"}"):
        fail("element outside SVG namespace")
    tag=elem.tag.split("}",1)[1]
    if tag not in SVG_TAGS:fail("unsupported SVG element: "+tag)
    return tag

def numbers(raw,maxcount=100_000):
    vals=[];pos=0
    while pos<len(raw):
        pos=LIST_SEP.match(raw,pos).end()
        if pos==len(raw):break
        m=NUM_RX.match(raw,pos)
        if not m:fail("invalid numeric list")
        v=float(m.group());pos=m.end()
        if not math.isfinite(v) or abs(v)>1e6:fail("unbounded numeric value")
        vals.append(v)
        if len(vals)>maxcount:fail("too many numeric parameters")
    return vals

def svg_length(raw,nonnegative=False):
    m=LENGTH_RX.fullmatch(str(raw).strip())
    if not m:fail("unsupported length unit or expression")
    x=float(m.group(1))*UNIT[m.group(2) or ""]
    if not math.isfinite(x) or abs(x)>1e6 or nonnegative and x<0:fail("invalid geometry length")
    return x

def svg_color(raw,inherited):
    v=raw.strip().lower()
    if v=="inherit":return inherited
    if v=="none":return None
    if v in NAMED:return NAMED[v]
    if re.fullmatch(r"#[a-f0-9]{3}",v):return tuple(int(c*2,16) for c in v[1:])
    if re.fullmatch(r"#[a-f0-9]{6}",v):return tuple(int(v[i:i+2],16) for i in (1,3,5))
    m=re.fullmatch(r"rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)",v)
    if m:
        c=tuple(int(x) for x in m.groups())
        if all(x<=255 for x in c):return c
    fail("unsupported nonliteral paint")

def svg_opacity(raw,inherited=1.):
    if raw.strip()=="inherit":return inherited
    if not re.fullmatch(NUMBER,raw.strip()):fail("unsupported opacity syntax")
    f=float(raw)
    if f not in (0.,1.):fail("fractional opacity outside opaque subset")
    return f

def bounded_matrix(m):
    if not np.all(np.isfinite(m)) or np.max(np.abs(m[:2,:2]))>10_000 or np.max(np.abs(m[:2,2]))>1_000_000:
        fail("composed transform outside bounded subset")
    return m

def svg_transform(raw):
    pos=0;count=0;mat=np.eye(3)
    while pos<len(raw):
        pos=LIST_SEP.match(raw,pos).end()
        if pos==len(raw):break
        m=re.match(r"([A-Za-z]+)\s*\(([^()]*)\)",raw[pos:])
        if not m:fail("invalid transform")
        name,vs=m.groups();v=numbers(vs,6)
        lens={"matrix":{6},"translate":{1,2},"scale":{1,2},"rotate":{1,3},"skewX":{1},"skewY":{1}}
        if name not in lens or len(v) not in lens[name]:fail("unsupported transform")
        step=np.eye(3)
        if name=="matrix":
            a,b,c,d,e,f=v;step=np.array([[a,c,e],[b,d,f],[0,0,1.]],dtype=float)
        elif name=="translate":step[0,2]=v[0];step[1,2]=v[1] if len(v)>1 else 0
        elif name=="scale":step[0,0]=v[0];step[1,1]=v[1] if len(v)>1 else v[0]
        elif name=="rotate":
            cs=math.cos(math.radians(v[0]));sn=math.sin(math.radians(v[0]))
            step[:2,:2]=[[cs,-sn],[sn,cs]]
            if len(v)==3:
                center=np.array(v[1:]);step[:2,2]=center-step[:2,:2]@center
        else:step[0,1]=math.tan(math.radians(v[0])) if name=="skewX" else 0;step[1,0]=math.tan(math.radians(v[0])) if name=="skewY" else 0
        mat=bounded_matrix(mat@step)
        pos+=m.end();count+=1
        if count>64:fail("too many transforms")
    return mat,count>0

def svg_path(d):
    # Parse real command groups (implicit repeats allowed); reject malformed
    # commands rather than letting different renderers interpret partial paths.
    toks=re.findall(rf"[MmLlHhVvCcSsQqTtAaZz]|{NUMBER}|[^\s,]",d)
    if not toks or toks[0] not in ("M","m"):fail("path must start with move")
    if len(toks)>MAX_SVG_PARAMS:fail("too many path tokens")
    i=0;cmd=None;groups=0
    narg={"M":2,"L":2,"H":1,"V":1,"C":6,"S":4,"Q":4,"T":2,"A":7,"Z":0}
    while i<len(toks):
        t=toks[i]
        if len(t)==1 and t.upper() in narg:
            cmd=t.upper();i+=1
            if cmd=="Z":cmd=None;continue
        if cmd is None:fail("numeric path group without command")
        n=narg[cmd]
        if i+n>len(toks) or any(not re.fullmatch(NUMBER,x) for x in toks[i:i+n]):fail("incomplete or unsupported path command")
        v=[float(x) for x in toks[i:i+n]]
        if any(not math.isfinite(x) or abs(x)>1e6 for x in v):fail("invalid path coordinates")
        if cmd=="A" and (v[0]<0 or v[1]<0 or toks[i+3] not in ("0","1") or toks[i+4] not in ("0","1")):fail("unsupported arc flags/radii")
        i+=n;groups+=1
        if cmd=="M":cmd="L"
    return groups

def svg_document(path):
    if path.stat().st_size>MAX_SVG:fail("SVG exceeds offline diagnostic byte limit")
    raw=path.read_bytes()
    text=raw.decode("utf-8-sig")
    # UTF-8 only; no DTD/entity declarations, processing instructions/stylesheets,
    # nonstandard entity syntax or external references. Standard XML parser
    # never renders raw until this allowlist pass succeeds.
    body=re.sub(r"^\s*<\?xml\s+[^?]*\?>","",text,count=1)
    if "\x00" in text or "<?" in body or re.search(r"<!\s*(?:DOCTYPE|ENTITY)|\bSYSTEM\s+['\"]|\bPUBLIC\s+['\"]",body,re.I):
        fail("DTD/entity or processing instruction prohibited")
    if re.search(r"<\?xml\s+[^?]*encoding\s*=\s*['\"](?!utf-8['\"]|UTF-8['\"])",text):fail("SVG must be UTF-8")
    root=ET.fromstring(text)
    if svg_tag(root)!="svg":fail("expected SVG root")
    if len(list(root.iter()))>MAX_SVG_ELEMENTS:fail("too many SVG elements")
    return root

def viewbox(elem):
    v=elem.get("viewBox")
    if v is None:return None
    vals=numbers(v,4)
    if len(vals)!=4 or vals[2]<.001 or vals[3]<.001:fail("invalid or unbounded viewBox")
    return vals

def svg_geometry(elem,tag,root=False):
    if tag in ("svg","rect","circle","ellipse","line"):
        for attr in GEOMETRY[tag]-{"viewBox","preserveAspectRatio"}:
            if attr not in elem.attrib:continue
            val=svg_length(elem.get(attr),attr in {"width","height","r","rx","ry"})
            if tag=="svg" and attr in {"width","height"} and (val<.001 or val>4096):fail("unbounded viewport")
        if tag=="svg":
            v=viewbox(elem)
            if "preserveAspectRatio" in elem.attrib and not re.fullmatch(r"(?:none|x(?:Min|Mid|Max)Y(?:Min|Mid|Max)(?:\s+(?:meet|slice))?)",elem.get("preserveAspectRatio").strip()):fail("unsupported aspect policy")
            if elem.get("width") is None or elem.get("height") is None:fail("viewport needs explicit finite width/height")
            if v is not None and max(svg_length(elem.get("width"))/v[2],svg_length(elem.get("height"))/v[3])>10_000:fail("unbounded viewBox scale")
    elif tag=="path":return svg_path(elem.get("d",""))
    elif tag in ("polygon","polyline"):
        points=numbers(elem.get("points",""))
        if len(points)%2 or len(points)<(6 if tag=="polygon" else 4):fail("invalid points list")
        return len(points)
    return 0

def inspect_svg(root):
    paints=[];counts=collections.defaultdict(lambda:[0,0]);total_params=0
    def visit(elem,st,depth,direct_root_child=False):
        nonlocal total_params
        if depth>64:fail("SVG tree too deep")
        tag=svg_tag(elem)
        # id only metadata; appearance-affecting CSS classes/styles/unknown
        # attributes, href/use, URL paints, clipPaths, masks, embedded rasters,
        # filters and text all excluded before invoking the renderer.
        if set(elem.attrib)-PRESENT-GEOMETRY[tag]-{"id"}:fail("unsupported SVG attribute(s)")
        if tag not in SVG_CONTAINER|{"title","desc"} and len(elem):fail("unexpected child in primitive")
        if tag not in {"title","desc"} and (elem.text or "").strip():fail("unexpected SVG text")
        if tag in {"title","desc"} and len(elem):fail("unsupported nested metadata")
        total_params+=svg_geometry(elem,tag,root=depth==0)
        if total_params>MAX_SVG_PARAMS:fail("too many path parameters")
        s=dict(st)
        if tag=="svg":
            vb=viewbox(elem)
            if vb is not None:
                gain=max(1.,svg_length(elem.get("width"),True)/vb[2],svg_length(elem.get("height"),True)/vb[3])
                s["viewport_gain"]*=gain
                if s["viewport_gain"]*max(1.,np.max(np.abs(s["matrix"][:2,:2])))>10_000:fail("composed viewport scale exceeds bounded subset")
        for k in ("fill","stroke"):
            if k in elem.attrib:s[k]=svg_color(elem.get(k),s[k])
        for k in ("fill-opacity","stroke-opacity"):
            if k in elem.attrib:s[k]=svg_opacity(elem.get(k),s[k])
        if "opacity" in elem.attrib:
            # Ancestor zero opacity remains zero. Fractional group alpha is
            # never approximated by per-shape independent paint.
            s["hidden"]=s["hidden"] or svg_opacity(elem.get("opacity"))==0
        if "display" in elem.attrib:
            value=elem.get("display").strip()
            if value not in ("none","inline","block","inherit"):fail("unsupported display")
            s["hidden"]=s["hidden"] or value=="none"
        if "visibility" in elem.attrib:
            v=elem.get("visibility").strip()
            if v not in ("hidden","collapse","visible","inherit"):fail("unsupported visibility")
            if v!="inherit":s["visibility"]=v
        if "transform" in elem.attrib:
            matrix,has=svg_transform(elem.get("transform"));s["matrix"]=bounded_matrix(s["matrix"]@matrix);s["transform"]=has or s["transform"]
            if s["viewport_gain"]*max(1.,np.max(np.abs(s["matrix"][:2,:2])))>10_000:fail("composed transform and viewport scale exceed bounded subset")
        if "stroke-width" in elem.attrib:
            v=elem.get("stroke-width").strip()
            if v!="inherit":s["stroke-width"]=svg_length(v,True)
        choices={"fill-rule":{"nonzero","evenodd","inherit"},"stroke-linecap":{"butt","round","square","inherit"},"stroke-linejoin":{"miter","round","bevel","inherit"}}
        for k,vals in choices.items():
            if k in elem.attrib and elem.get(k).strip() not in vals:fail("unsupported geometric presentation value")
        for k in ("stroke-miterlimit","stroke-dashoffset"):
            if k in elem.attrib and elem.get(k).strip()!="inherit":svg_length(elem.get(k),k=="stroke-miterlimit")
        if "stroke-dasharray" in elem.attrib and elem.get("stroke-dasharray").strip() not in ("none","inherit"):
            q=numbers(elem.get("stroke-dasharray"),64)
            if not q or any(v<0 for v in q):fail("unsupported dash pattern")
        if tag in SVG_SHAPES:
            f=s["fill"] if s["fill-opacity"] and tag!="line" else None
            stroke=s["stroke"] if s["stroke-opacity"] and s["stroke-width"] else None
            if s["hidden"] or s["visibility"]!="visible": f=stroke=None
            if f is not None or stroke is not None:
                for i,key in enumerate((f,stroke)):
                    if key is not None:counts[key][i]+=1
                paints.append({"elem":elem,"fill":f,"stroke":stroke,"direct_untransformed_rect":tag=="rect" and direct_root_child and not s["transform"]})
        for ch in elem:
            if (ch.tail or "").strip():fail("unexpected SVG text tail")
            visit(ch,s,depth+1,direct_root_child=depth==0)
    visit(root,{"fill":(0,0,0),"stroke":None,"fill-opacity":1.,"stroke-opacity":1.,"stroke-width":1.,
                "hidden":False,"visibility":"visible","transform":False,"matrix":np.eye(3),"viewport_gain":1.},0)
    return paints,counts

def sphere_ids(keys):
    # Extreme points on a sphere: convex RGB edge mixtures of *other* IDs
    # cannot equal an ID in exact arithmetic. Integer rounding is handled by
    # requiring simultaneous exact original source RGB at the same pixel.
    if len(keys)>MAX_PAINTS:fail("too many authored SVG paints")
    out={}
    n=max(1,len(keys));phi=(1+math.sqrt(5))/2
    for i,k in enumerate(keys):
        z=1-2*(i+.5)/n;theta=2*math.pi*i/phi
        r=math.sqrt(max(0.,1-z*z))
        out[k]=tuple(round(128+100*x) for x in (r*math.cos(theta),r*math.sin(theta),z))
    return out

def svg_hex(c):return "#"+"".join("%02x"%v for v in c)

def root_resized(root,side):
    tree=copy.deepcopy(root);w=svg_length(root.get("width"),True);h=svg_length(root.get("height"),True)
    if max(w,h)>4096 or w*h>4_000_000:fail("SVG intrinsic viewport exceeds diagnostic limits")
    if tree.get("viewBox") is None:tree.set("viewBox",f"0 0 {w} {h}")
    scale=side/max(w,h);ww=max(1,round(w*scale));hh=max(1,round(h*scale))
    tree.set("width",str(ww));tree.set("height",str(hh))
    return ET.tostring(tree,encoding="unicode"),ww,hh

SVG_RENDER_JS=r"""
import {loadImage,createCanvas} from '@napi-rs/canvas';
const request=JSON.parse(await new Promise(resolve=>{let s='';process.stdin.setEncoding('utf8');process.stdin.on('data',x=>s+=x);process.stdin.on('end',()=>resolve(s));}));
async function render(svg,w,h){
  const image=await loadImage(Buffer.from(svg));
  if(image.width!==w||image.height!==h)throw Error('renderer viewport mismatch');
  const cv=createCanvas(w,h),ctx=cv.getContext('2d');ctx.drawImage(image,0,0);
  return ctx.getImageData(0,0,w,h).data;
}
const metrics=[];
for(const i of request.inputs){
 const source=await render(i.original,i.width,i.height),id=await render(i.id,i.width,i.height);
 const ids=new Map(request.colors.map((c,j)=>[c.id[0]*65536+c.id[1]*256+c.id[2],j]));
 const rawIndex=new Map(request.colors.map((c,j)=>[c.raw[0]*65536+c.raw[1]*256+c.raw[2],j]));const raw=new Set(rawIndex.keys());
 const count=request.colors.map(()=>({idExact:0,sourceExact:0,pairedExact:0,pairedExact3x3:0}));
 let opaque=0,partial=0,unknownIdOpaque=0,unknownRawExact3x3=0,alphaMismatch=0;
 const pairLabels=new Int16Array(i.width*i.height).fill(-1);
 const srcCode=p=>source[4*p]*65536+source[4*p+1]*256+source[4*p+2];
 for(let p=0;p<pairLabels.length;p++){
  const k=4*p;if(source[k+3]!==id[k+3])alphaMismatch++;
  if(source[k+3]!==255){if(source[k+3])partial++;continue;}
  opaque++;
  const s=srcCode(p),j=ids.get(id[k]*65536+id[k+1]*256+id[k+2]);
  if(id[k+3]!==255||j===undefined)unknownIdOpaque++;
  else {
   count[j].idExact++;
   const c=request.colors[j].raw;
   if(s===c[0]*65536+c[1]*256+c[2]){count[j].pairedExact++;pairLabels[p]=j;}
  }
 }
 for(let y=1;y<i.height-1;y++)for(let x=1;x<i.width-1;x++){
  const p=y*i.width+x,j=pairLabels[p],s=srcCode(p);
  let pairedCore=j>=0,rawCore=source[4*p+3]===255;
  for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
   const q=p+dy*i.width+dx;
   if(pairLabels[q]!==j)pairedCore=false;
   if(source[q*4+3]!==255||srcCode(q)!==s)rawCore=false;
  }
  if(pairedCore)count[j].pairedExact3x3++;
  if(rawCore&&!raw.has(s))unknownRawExact3x3++;
 }
 for(let p=0;p<pairLabels.length;p++)if(source[4*p+3]===255){
  const s=srcCode(p);if(raw.has(s)){const j=rawIndex.get(s);if(j!==undefined)count[j].sourceExact++;}
 }
 metrics.push({width:i.width,height:i.height,opaque,partial,unknownIdOpaque,unknownRawExact3x3,alphaMismatch,count});
}
console.log(JSON.stringify(metrics));
"""

def render_svg_ids(root,copyroot,colors):
    inputs=[]
    for side in (512,1024,2048):
        original,w,h=root_resized(root,side)
        coded,ww,hh=root_resized(copyroot,side)
        if (w,h)!=(ww,hh):fail("ID/source viewport mismatch")
        inputs.append({"original":original,"id":coded,"width":w,"height":h})
    repo=Path(__file__).resolve().parent.parent
    request=json.dumps({"inputs":inputs,"colors":[{"raw":k,"id":v} for k,v in colors.items()]})
    cmd=["node","--input-type=module","-e",SVG_RENDER_JS]
    try:
        p=subprocess.run(cmd,input=request,text=True,cwd=repo,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=45,check=True)
    except (subprocess.CalledProcessError,subprocess.TimeoutExpired,FileNotFoundError):
        fail("configured SVG renderer unavailable or refused diagnostic source")
    return json.loads(p.stdout)

def evaluate_svg(path):
    report={"schemaVersion":1,"provenance":"authored-static-svg-paint-diagnostic-not-physical-ink",
            "simple_opaque_path_candidate":False,"exclusions":[]}
    try:
        root=svg_document(path)
        # Work on an in-memory copy, not original file. Same strict parser
        # validates copied document and resolves inherited paint properties.
        copyroot=copy.deepcopy(root);paints,counts=inspect_svg(copyroot)
        keys=list(counts)
        if len(keys)>MAX_PAINTS:fail("too many SVG paint identities")
        if not paints:fail("no visible opaque paint declarations")
        colors=sphere_ids(keys)
        for paint in paints:
            e=paint["elem"]
            # Explicit paint values override inherited colors in the ID copy;
            # keep actual geometry/transform and presentation semantics intact.
            for attr in ("fill","stroke"):
                key=paint[attr]
                e.set(attr,svg_hex(colors[key]) if key is not None else "none")
        # A first opaque untransformed rect visibly filling the viewport can
        # be a conditional matte role. Never remove the same color if other
        # shapes also use it; don't infer transparent background from RGB.
        matte=[]; first=paints[0]
        if first["direct_untransformed_rect"] and first["fill"] is not None:
            v=viewbox(root) or [0,0,svg_length(root.get("width"),True),svg_length(root.get("height"),True)]
            e=first["elem"]
            x=svg_length(e.get("x","0"));y=svg_length(e.get("y","0"))
            w=svg_length(e.get("width","0"),True);h=svg_length(e.get("height","0"),True)
            xx=max(0,min(v[0]+v[2],x+w)-max(v[0],x)); yy=max(0,min(v[1]+v[3],y+h)-max(v[1],y))
            coverage=xx*yy/(v[2]*v[3])
            # Rounded rectangle/viewport transform can affect actual coverage.
            viewport_ratio=svg_length(root.get("width"),True)/svg_length(root.get("height"),True)
            aspect_match=abs((v[2]/v[3])/viewport_ratio-1)<=.01 or root.get("preserveAspectRatio")=="none"
            if coverage>=.95 and aspect_match and not svg_length(e.get("rx","0"),True) and not svg_length(e.get("ry","0"),True) and not root.get("transform"):
                matte=[c for c in (first["fill"],first["stroke"]) if c is not None and sum(counts[c])==1]
                report["first_page_rectangle_hypothesis"]={"page_bbox_coverage_pct":roundv(coverage*100,3),"exclusive_authored_paints":[svg_hex(c) for c in matte],
                   "only_if_confirmed_nonprinting_or_matches_fabric":True}
        metrics=render_svg_ids(root,copyroot,colors)
        if any(m["alphaMismatch"] or m["unknownRawExact3x3"] for m in metrics):
            fail("ID/original renderer semantics disagree (alpha or unexpected exact color core)")
        report["render_stats"]=[{k:v for k,v in m.items() if k!="count"} for m in metrics]
        report["authored_paints"]=[]
        visible=[]
        for i,k in enumerate(keys):
            evidence=[m["count"][i] for m in metrics]
            positive=any(x["pairedExact"]>0 for x in evidence)
            if positive:visible.append(k)
            report["authored_paints"].append({"source_rgb":svg_hex(k),"fill_commands":counts[k][0],"stroke_commands":counts[k][1],
                "visibility_by_scale":evidence,"positive_visibility":positive,"only_first_rect":k in matte})
        report["hypothesis_including_all_visible_paints"]=[svg_hex(c) for c in visible]
        report["hypothesis_if_backdrop_excluded"]=[svg_hex(c) for c in visible if c not in matte]
        report["unresolved_declared_paints"]=[svg_hex(c) for c in keys if c not in visible]
        # No exact witness at bounded raster does NOT prove hidden/occluded:
        # separate complete visibility from an observed subset.
        report["simple_opaque_path_candidate"]=True
        report["complete_visibility_witness"]=len(visible)==len(keys)
        report["warning"]="Exact paired opaque color-ID/source pixels are positive visibility evidence; zero is unresolved, especially for subpixel marks or occlusion. No physical ink count follows. This is not a sanitizer."
    except (ValueError,UnicodeError,ET.ParseError,TypeError) as e:
        report["exclusions"].append(str(e))
    return report


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source",type=Path,help="Authorized static PDF or SVG source");parser.add_argument("--page",type=int,default=1)
    parser.add_argument("--out",type=Path)
    args=parser.parse_args()
    result=evaluate_svg(args.source) if args.source.suffix.lower()==".svg" else evaluate(args.source,args.page-1)
    s=json.dumps(result,ensure_ascii=False,indent=2,allow_nan=False)
    if args.out:
        with args.out.open("x",encoding="utf-8") as f:f.write(s+"\n")
    else:print(s)

if __name__=="__main__":main()
