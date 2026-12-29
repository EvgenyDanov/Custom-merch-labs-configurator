#!/usr/bin/env python3
"""Extract the source and actual `ref` previews from a literal JSON HTML export.

Private local diagnostic files only. No HTML execution and never reads `auto`
images as references. Requires explicit per-title metadata with a non-sensitive
id and a fabric hypothesis; optional original path is metadata only.
"""
import argparse
import base64
import io
import json
from pathlib import Path
from hashlib import sha256
from PIL import Image

MAX_HTML=32*1024*1024
MAX_PREVIEW=8*1024*1024
MAX_PIXELS=4_000_000


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('html',type=Path);p.add_argument('metadata',type=Path);p.add_argument('--out-dir',type=Path,required=True);a=p.parse_args()
    if a.html.stat().st_size>MAX_HTML:raise ValueError('HTML byte limit')
    s=a.html.read_text(encoding='utf-8-sig');marker='const data=';j,_=json.JSONDecoder().raw_decode(s[s.index(marker)+len(marker):].lstrip())
    md=json.loads(a.metadata.read_text());out=a.out_dir.resolve();out.mkdir(parents=True,exist_ok=True)
    if not isinstance(j,list) or not 1<=len(j)<=32:raise ValueError('HTML job count')
    result={'provenance':'HTML literal JSON; actual ref designer WEBP previews; never use auto rows; approximate/not exact film validation','jobs':[]}
    ids=set()
    for x in j:
        m=md[x['title']];id=m['id'];fabric=m['fabric']
        if id in ids or not id or not all(c.isalnum() or c in '-_' for c in id):raise ValueError('invalid identifier')
        if len(fabric)!=7 or fabric[0]!='#' or any(c not in '0123456789abcdefABCDEF' for c in fabric[1:]):raise ValueError('invalid fabric hypothesis')
        ids.add(id);d=out/id;d.mkdir(exist_ok=True)
        def extract(uri,fn,mode):
            prefix,encoded=uri.split(',',1)
            if prefix not in ('data:image/webp;base64','data:image/png;base64','data:image/jpeg;base64'):raise ValueError('non-raster preview')
            raw=base64.b64decode(encoded,validate=True)
            if len(raw)>MAX_PREVIEW:raise ValueError('preview byte limit')
            with Image.open(io.BytesIO(raw)) as im:
                if max(im.size)>2048 or im.width*im.height>MAX_PIXELS:raise ValueError('preview dimensions')
                decoded=im.convert(mode);decoded.save(d/fn)
                return {'file':str(d/fn),'width':decoded.width,'height':decoded.height,'preview_sha256':sha256(raw).hexdigest()}
        r={'id':id,'title':x['title'],'technology':x['tech'],'settings':x['settings'],'note':x.get('note',''),'fabric':fabric,'fabric_source':m.get('fabric_source','explicit hypothesis, not verified print substrate'),'source':extract(x['photo'],'source.png','RGBA'),'plates':[]}
        if 'original' in m:r['original']=m['original']
        if not 1<=len(x['rows'])<=16:raise ValueError('invalid plate count')
        for n,q in enumerate(x['rows']):
            r['plates'].append({'index':n,'title':q['title'],'designer_preview_role':q['title'],'studio_suggested_ink':q['ink'],'source':'ref only','polarity':'black pigment on white background','preview_coverage_reported':q.get('a'),**extract(q['ref'],f'plate-{n:02}.png','L')})
        result['jobs'].append(r)
    (out/'manifest.json').write_text(json.dumps(result,ensure_ascii=False,indent=2,allow_nan=False))

if __name__=='__main__':main()
