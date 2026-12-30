/** Strict, bounded static SVG evidence. This is intentionally NOT an upload sanitizer.
 * Only literal vector paint is supported; the opt-in leaf-opacity witness is restricted to strong authored paint. Nothing external is resolved. */
const NS='http://www.w3.org/2000/svg';
const MAX_BYTES=2*1024*1024,MAX_ELEMENTS=5000,MAX_PARAMS=100_000,MAX_DEPTH=48;
const NUMBER='[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+-]?\\d+)?';
const NUM_FULL=new RegExp(`^${NUMBER}$`),NUM_TOKEN=new RegExp(NUMBER,'y');
const SPACE=/[ \t\r\n]/;
const GRADIENTS=new Set(['linearGradient','radialGradient']);
const PAINT_SERVER_TAGS=new Set(['defs',...GRADIENTS,'stop']);
const SHAPES=new Set(['path','rect','circle','ellipse','polygon','polyline','line']);
const GEOMETRY:Record<string,string[]>={svg:['width','height','viewBox','preserveAspectRatio'],g:[],path:['d'],rect:['x','y','width','height','rx','ry'],circle:['cx','cy','r'],ellipse:['cx','cy','rx','ry'],polygon:['points'],polyline:['points'],line:['x1','y1','x2','y2'],title:[],desc:[]};
const PRESENT=new Set(['fill','stroke','stroke-width','fill-rule','stroke-linecap','stroke-linejoin','stroke-miterlimit','stroke-dasharray','stroke-dashoffset','opacity','fill-opacity','stroke-opacity','display','visibility','transform']);
const STYLE=new Set([...PRESENT].filter(v=>v!=='transform'));
const COLOR:Record<string,string>={black:'#000000',white:'#ffffff',red:'#ff0000',green:'#008000',blue:'#0000ff',yellow:'#ffff00',lime:'#00ff00',cyan:'#00ffff',aqua:'#00ffff',magenta:'#ff00ff',fuchsia:'#ff00ff',gray:'#808080',grey:'#808080',navy:'#000080',teal:'#008080',purple:'#800080',maroon:'#800000',olive:'#808000',silver:'#c0c0c0',orange:'#ffa500'};
const OWN=(a:object,k:string)=>Object.hasOwn(a,k);
function assert(ok:unknown,reason:string):asserts ok {if(!ok)throw new Error(reason);}
interface Node {name:string;attrs:Record<string,string>;children:Node[];text:string}
interface State {fill:string|null;stroke:string|null;fillOpacity:number;strokeOpacity:number;strokeWidth:number;hidden:boolean;visibility:string;matrix:Matrix;transformed:boolean}
type Matrix=[number,number,number,number,number,number];
interface Rect {x:number;y:number;w:number;h:number}
interface Paint {node:Node;fill:string|null;stroke:string|null;rect?:Rect;fullyCovered:boolean;directRoot:boolean;gradient?:string}
export interface V5AuthoredPaint {sourceHex:string;fillCommands:number;strokeCommands:number;allCommandsCovered:boolean;firstRectangleHypothesis:boolean}
export interface V5VectorDocument {width:number;height:number;paints:V5AuthoredPaint[];canonical:string;recolor: (fn:(hex:string)=>string)=>string;pathParameters:number;fractionalPaintOpacity?:true;singleInkGradient?:true;opaqueTwoStopGradient?:true;localLeafUse?:true}
function num(v:string){assert(NUM_FULL.test(v),'invalid-number');const n=Number(v);assert(Number.isFinite(n)&&Math.abs(n)<=1e6,'unbounded-number');return n;}
function nums(v:string,max=MAX_PARAMS):number[]{
 const out:number[]=[];let i=0;
 while(i<v.length){while(i<v.length&&(SPACE.test(v[i])||v[i]===','))i++;if(i===v.length)break;NUM_TOKEN.lastIndex=i;const m=NUM_TOKEN.exec(v);assert(m,'invalid-number-list');out.push(num(m[0]));assert(out.length<=max,'number-budget');i=NUM_TOKEN.lastIndex;}
 return out;
}
function length(v:string,nonnegative=false){const m=new RegExp(`^(${NUMBER})(px|pt|pc|mm|cm|in)?$`).exec(v.trim());assert(m,'unsupported-length');const n=num(m[1])*({'':1,px:1,pt:96/72,pc:16,mm:96/25.4,cm:96/2.54,in:96}[m[2]??'']??NaN);assert(Number.isFinite(n)&&Math.abs(n)<=1e6&&(!nonnegative||n>=0),'invalid-length');return n;}
function color(v:string,previous:string|null):string|null{
 v=v.trim().toLowerCase();if(v==='inherit')return previous;if(v==='none')return null;if(OWN(COLOR,v))return COLOR[v];
 if(/^#[abcdef0-9]{6}$/.test(v))return v;if(/^#[abcdef0-9]{3}$/.test(v))return '#'+[...v.slice(1)].map(c=>c+c).join('');
 const m=/^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/.exec(v);if(m&&m.slice(1).every(c=>Number(c)<=255))return '#'+m.slice(1).map(c=>Number(c).toString(16).padStart(2,'0')).join('');
 throw new Error('unsupported-paint');
}
function binaryOpacity(v:string,previous?:number){if(v==='inherit'&&previous!==undefined)return previous;assert(v==='0'||v==='1'||/^0(?:\.0+)?$|^1\.0+$/.test(v),'fractional-opacity');return Number(v);}
function multiply(m:Matrix,n:Matrix):Matrix {const [a,b,c,d,e,f]=m,[A,B,C,D,E,F]=n;const r:Matrix=[a*A+c*B,b*A+d*B,a*C+c*D,b*C+d*D,a*E+c*F+e,b*E+d*F+f];assert(r.every((v,i)=>Number.isFinite(v)&&Math.abs(v)<=(i<4?10000:1e6)),'unbounded-transform');return r;}
const ID:Matrix=[1,0,0,1,0,0];
function transform(v:string):Matrix {
 let i=0,n=0,out:Matrix=ID;
 while(i<v.length){while(i<v.length&&(SPACE.test(v[i])||v[i]===','))i++;if(i===v.length)break;const m=/^([A-Za-z]+)\s*\(([^()]*)\)/.exec(v.slice(i));assert(m,'invalid-transform');const a=nums(m[2],6),r=m[1];const c=Math.cos((a[0]??0)*Math.PI/180),s=Math.sin((a[0]??0)*Math.PI/180);let p:Matrix;
 if(r==='matrix'&&a.length===6)p=a as Matrix;
 else if(r==='translate'&&[1,2].includes(a.length))p=[1,0,0,1,a[0],a[1]??0];
 else if(r==='scale'&&[1,2].includes(a.length))p=[a[0],0,0,a[1]??a[0],0,0];
 else if(r==='rotate'&&[1,3].includes(a.length)){const x=a[1]??0,y=a[2]??0;p=[c,s,-s,c,x-c*x+s*y,y-s*x-c*y];}
 else if(r==='skewX'&&a.length===1)p=[1,0,Math.tan(a[0]*Math.PI/180),1,0,0];
 else if(r==='skewY'&&a.length===1)p=[1,Math.tan(a[0]*Math.PI/180),0,1,0,0];
 else throw new Error('invalid-transform');
 out=multiply(out,p);i+=m[0].length;assert(++n<=64,'transform-budget');
 }
 assert(n>0,'empty-transform');return out;
}
function pathParams(v:string){
 // Complete SVG command groups; compressed arc flags deliberately unsupported.
 const toks:string[]=[];let i=0;while(i<v.length){const t=v[i];if(SPACE.test(t)||t===','){i++;continue;}if(/[MmLlHhVvCcSsQqTtAaZz]/.test(t)){toks.push(t);i++;}else{NUM_TOKEN.lastIndex=i;const m=NUM_TOKEN.exec(v);assert(m,'invalid-path');toks.push(m[0]);i=NUM_TOKEN.lastIndex;}assert(toks.length<=MAX_PARAMS,'path-budget');}
 assert(toks.length>0&&/^[Mm]$/.test(toks[0]),'invalid-path-move');
 const counts:Record<string,number>={M:2,L:2,H:1,V:1,C:6,S:4,Q:4,T:2,A:7,Z:0};i=0;let cmd='',cursor=[0,0],start=[0,0];
 // Absolute and cumulative relative coordinates are bounded, including control points.
 while(i<toks.length){const t=toks[i];if(/^[A-Za-z]$/.test(t)){cmd=t;i++;if(cmd.toUpperCase()==='Z'){cursor=[...start];cmd='';continue;}}assert(cmd,'invalid-path-command');const upper=cmd.toUpperCase(),n=counts[upper];assert(n&&i+n<=toks.length,'incomplete-path');const a=toks.slice(i,i+n).map(num);const rel=cmd!==upper;
 if(upper==='A'){assert(a[0]>=0&&a[1]>=0&&['0','1'].includes(toks[i+3])&&['0','1'].includes(toks[i+4]),'invalid-arc');}
 const pairs=upper==='H'?[[a[0],rel?0:cursor[1]]]:upper==='V'?[[rel?0:cursor[0],a[0]]]:upper==='A'?[[a[5],a[6]]]:Array.from({length:n/2},(_,j)=>[a[2*j],a[2*j+1]]);
 for(const [x,y] of pairs)assert(Math.abs(x+(rel?cursor[0]:0))<=1e6&&Math.abs(y+(rel?cursor[1]:0))<=1e6,'unbounded-path');
 const p=pairs.at(-1)!;cursor=[p[0]+(rel?cursor[0]:0),p[1]+(rel?cursor[1]:0)];if(upper==='M'){start=[...cursor];cmd=rel?'l':'L';}i+=n;
 }
 return toks.length;
}
function xml(raw:Uint8Array,gradient=false,localLeafUse=false):Node{
 assert(raw.length>0&&raw.length<=MAX_BYTES,'source-byte-budget');let s=new TextDecoder('utf-8',{fatal:true}).decode(raw);
 assert(!/[\0-\x08\x0b\x0c\x0e-\x1f&]/.test(s),'unsupported-xml-character-or-entity');
 s=s.replace(/^\s*<\?xml\s+version\s*=\s*(?:"1\.0"|'1\.0')(?:\s+encoding\s*=\s*(?:"[Uu][Tt][Ff]-8"|'[Uu][Tt][Ff]-8'))?(?:\s+standalone\s*=\s*(?:"(?:yes|no)"|'(?:yes|no)'))?\s*\?>/,'');
 const stack:Node[]=[];let root:Node|undefined,i=0,total=0;
 while(i<s.length){
  if(s.startsWith('<!--',i)){const end=s.indexOf('-->',i+4);assert(end>=0&&!s.slice(i+4,end).includes('--'),'invalid-comment');i=end+3;continue;}
  if(s[i]!=='<'){const e=s.indexOf('<',i),end=e<0?s.length:e,value=s.slice(i,end);const node=stack.at(-1);if(node&&(node.name==='title'||node.name==='desc'))node.text+=value;else assert(!value.trim(),'unexpected-text');i=end;continue;}
  if(s.startsWith('</',i)){const m=/^<\/([a-zA-Z][a-zA-Z0-9]*)\s*>/.exec(s.slice(i));assert(m&&stack.at(-1)?.name===m[1],'unbalanced-xml');stack.pop();i+=m[0].length;continue;}
  const tag=/^<([a-zA-Z][a-zA-Z0-9]*)/.exec(s.slice(i));assert(tag&&(OWN(GEOMETRY,tag[1])||gradient&&PAINT_SERVER_TAGS.has(tag[1])||localLeafUse&&(tag[1]==='use'||tag[1]==='defs')),'unsupported-tag');
  const name=tag[1];assert(++total<=MAX_ELEMENTS&&stack.length<=MAX_DEPTH,'xml-tree-budget');i+=tag[0].length;
  const attrs:Record<string,string>=Object.create(null);let closed=false;
  while(i<s.length){const before=i;while(i<s.length&&SPACE.test(s[i]))i++;if(s.startsWith('/>',i)){i+=2;closed=true;break;}if(s[i]==='>'){i++;break;}assert(i>before,'missing-attribute-space');const a=/^([A-Za-z][A-Za-z0-9:-]*)\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/.exec(s.slice(i));assert(a&&!OWN(attrs,a[1]),'invalid-or-duplicate-attribute');attrs[a[1]]=a[2]??a[3];i+=a[0].length;assert(Object.keys(attrs).length<=40,'attribute-budget');}
  const node:Node={name,attrs,children:[],text:''};const parent=stack.at(-1);if(parent){const gp=gradient&&((parent.name==='svg'&&name==='defs')||(parent.name==='defs'&&GRADIENTS.has(name))||(GRADIENTS.has(parent.name)&&name==='stop'));const up=localLeafUse&&((parent.name==='svg'&&name==='defs')||(parent.name==='defs'&&SHAPES.has(name)));assert(gp||up||((parent.name==='svg'||parent.name==='g')&&(!gradient||!PAINT_SERVER_TAGS.has(name))&&(!localLeafUse||name!=='defs')),'unexpected-child');assert(name!=='svg','nested-viewport-unsupported');parent.children.push(node);}else{assert(!root&&name==='svg'&&attrs.xmlns===NS,'invalid-root');root=node;}
  if(!closed)stack.push(node);
 }
 assert(root&&stack.length===0,'unbalanced-xml');return root;
}
const unitless=(v:string|undefined,def=0)=>v===undefined?def:NUM_FULL.test(v.trim())?num(v.trim()):undefined;
function rectOf(a:Record<string,string>):Rect|undefined{
 const x=unitless(a.x),y=unitless(a.y),w=unitless(a.width),h=unitless(a.height),rx=unitless(a.rx),ry=unitless(a.ry);
 if(x===undefined||y===undefined||w===undefined||h===undefined||rx!==0||ry!==0||w<=0||h<=0)return;
 return {x,y,w,h};
}
function serialize(root:Node,overrides?:Map<Node,{fill:string;stroke:string}>,stopOverrides?:Map<Node,string>):string{
 function visit(node:Node):string{const a={...node.attrs};const change=overrides?.get(node);const stopColor=stopOverrides?.get(node);if(stopColor)a['stop-color']=stopColor;
  if(change)for(const kind of ['fill','stroke'] as const){
   const re=new RegExp(`(^|;)\\s*${kind}\\s*:[^;]*`);
   if(a.style!==undefined&&re.test(a.style))a.style=a.style.replace(re,(_,prefix:string)=>`${prefix}${kind}:${change[kind]}`);else a[kind]=change[kind];
  }
  const head='<'+node.name+Object.entries(a).map(([k,v])=>` ${k}="${v.replaceAll('"','&quot;')}"`).join('');return node.children.length||node.text?head+'>'+node.text+node.children.map(visit).join('')+`</${node.name}>`:head+'/>';}
 return visit(root);
}
/** SVG2 #UseElement: a local use inherits from its host and its x/y translation
 * follows the host transform. Expand only literal leaf references in a
 * strict bounded static proof, never the uploaded source. Independent clones
 * are essential: each host may supply a different inherited ink. */
function expandLocalLeafUses(root:Node):void {
 const idPattern=/^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/;
 const ids=new Map<string,Node>(),defs=root.children.filter(n=>n.name==='defs');
 const definitionLeaves=new Set<Node>(),usedDefs=new Set<Node>();
 let uses=0,expandedBytes=0;
 assert(defs.length<=1,'local-use-defs');
 if(defs.length){const d=defs[0];assert(!Object.keys(d.attrs).length&&!d.text&&d.children.length>0&&d.children.length<=32,'local-use-defs');for(const leaf of d.children){assert(SHAPES.has(leaf.name)&&!leaf.children.length&&!leaf.text&&leaf.attrs.id!==undefined,'local-use-definition');definitionLeaves.add(leaf);}}
 // Scan all raw nodes, not just used definitions or visible shapes, before
 // dropping anything. Restrict references to this document; no alternate
 // namespace, CSS, executable/resource attribute, or unresolved fragment.
 function collect(n:Node):void {
  const a=n.attrs;
  if(a.id!==undefined){assert(idPattern.test(a.id)&&!ids.has(a.id),'local-use-id');ids.set(a.id,n);}
  if(n.name==='use'){
   assert(!n.children.length&&!n.text&&Object.keys(a).every(k=>PRESENT.has(k)||['id','href','xlink:href','x','y','width','height'].includes(k)),'local-use-attributes');
   assert((a.href!==undefined)!==(a['xlink:href']!==undefined),'local-use-href');
   if(a['xlink:href']!==undefined)assert(root.attrs['xmlns:xlink']==='http://www.w3.org/1999/xlink','local-use-namespace');
   for(const k of ['width','height'])if(a[k]!==undefined)assert(a[k]==='100%','local-use-dimensions');
   for(const k of ['x','y'])if(a[k]!==undefined)num(a[k]);
   assert(++uses<=32,'local-use-count-budget');
  }else if(n.name==='defs')assert(defs[0]===n,'local-use-defs');
  else {
   const permitted=GEOMETRY[n.name];assert(permitted&&Object.keys(a).every(k=>PRESENT.has(k)||permitted.includes(k)||k==='id'||n===root&&['xmlns','xmlns:xlink','version','xml:space','x','y'].includes(k)),'local-use-attributes');
  }
  for(const c of n.children)collect(c);
 }
 collect(root);assert(uses>0,'no-local-use');
 function expand(n:Node):Node {
  if(n.name==='use'){
   const a=n.attrs,link=a.href??a['xlink:href'];
   assert(link?.[0]==='#'&&idPattern.test(link.slice(1)),'local-use-href');
   const target=ids.get(link.slice(1));assert(target&&SHAPES.has(target.name)&&!target.children.length&&!target.text,'local-use-target');
   if(definitionLeaves.has(target))usedDefs.add(target);
   // Bound the expansion before cloning; raw and canonical also share the
   // existing strict viewport byte/element/depth/geometry limits.
   expandedBytes+=Buffer.byteLength(serialize(target));assert(expandedBytes<=32768,'local-use-expanded-budget');
   const clone:Node={name:target.name,attrs:{...target.attrs},children:[],text:''};delete clone.attrs.id;
   const attrs:Record<string,string>={};for(const k of Object.keys(a))if(PRESENT.has(k))attrs[k]=a[k];
   const x=a.x===undefined?0:num(a.x),y=a.y===undefined?0:num(a.y);
   if(x||y)attrs.transform=(attrs.transform?attrs.transform+' ':'')+`translate(${x} ${y})`;
   return {name:'g',attrs,children:[clone],text:''};
  }
  n.children=n.children.filter(c=>c.name!=='defs').map(expand);return n;
 }
 expand(root);assert(usedDefs.size===definitionLeaves.size,'local-use-unused-definition');
 // The result is a fresh bounded literal tree and re-enters the original
 // strict parser. This checks every cloned path, inherited paint and transform.
}
export function inspectV5VectorDocument(raw:Uint8Array,options:{fractionalPaintOpacity?:boolean;singleInkGradient?:boolean;opaqueTwoStopGradient?:boolean;localLeafUse?:boolean;staticSourceViewport?:{width:number;height:number}}={}):V5VectorDocument {
 const twoStops=options.opaqueTwoStopGradient===true;
 // The opaque two-endpoint proof is deliberately exclusive. It cannot
 // open the former opacity, local-use or implicit-viewport grammar.
 assert(!twoStops||raw.length<=32768&&!options.singleInkGradient&&!options.fractionalPaintOpacity&&!options.localLeafUse&&!options.staticSourceViewport,'two-stop-gradient-options');
 const allowGradient=twoStops||options.singleInkGradient===true&&options.fractionalPaintOpacity===true;
 const strict=options.staticSourceViewport;
 assert(!strict||!allowGradient,'static-viewport-paint-server');
 const local=options.localLeafUse===true;assert(!local||!!strict&&!allowGradient&&!options.fractionalPaintOpacity,'local-use-only-static');
 let root=xml(raw,allowGradient,local);
 if(local){assert(raw.length<=32768,'local-use-source-budget');expandLocalLeafUses(root);const canonical=Buffer.from(serialize(root));assert(canonical.length<=32768,'local-use-expanded-budget');root=xml(canonical);}
 const ra=root.attrs;
 if(strict)assert(raw.length<=32768&&[strict.width,strict.height].every(v=>Number.isSafeInteger(v)&&v>0&&v<=2048)&&strict.width*strict.height<=262144,'static-viewport-budget');
 const implicit=!!strict&&ra.width===undefined&&ra.height===undefined&&ra.viewBox!==undefined;
 const viewportWidth=implicit?strict!.width:length(ra.width??'',true),viewportHeight=implicit?strict!.height:length(ra.height??'',true);
 if(strict)assert(viewportWidth===strict.width&&viewportHeight===strict.height,'static-viewport-dimensions');
 assert(viewportWidth>=1&&viewportHeight>=1&&viewportWidth<=2048&&viewportHeight<=2048&&viewportWidth*viewportHeight<=2_097_152,'viewport-budget');
 const vb=ra.viewBox===undefined?[0,0,viewportWidth,viewportHeight]:nums(ra.viewBox,4);assert(vb.length===4&&vb[2]>=.001&&vb[3]>=.001,'invalid-viewbox');
 if(implicit)assert(vb[2]<=2048&&vb[3]<=2048&&vb[2]/vb[3]>=1/8&&vb[2]/vb[3]<=8,'static-implicit-viewbox-budget');
 const gain=Math.max(1,viewportWidth/vb[2],viewportHeight/vb[3]);assert(gain<=10000,'unbounded-viewport-scale');
 const paints:Paint[]=[];let params=0,fractionalPaintOpacity=false;
 // Bounded authored single-ink opacity gradients. No inference from
 // dark/light RGB stops: every stop must explicitly declare one identical
 // RGB and an opacity. Never accept inheritance, links, CSS, transforms,
 // different inks, arbitrary paint servers, or unresolved definitions.
 const gradients=new Map<string,{hex:string;colors:string[];stops:Node[];used:boolean}>();
 const ids=new Set<string>();
 const defs=root.children.filter(n=>n.name==='defs');
 let extendedGradient=false;
 if(twoStops)assert(defs.length===1,'missing-two-stop-gradient');
 const checkIds=(n:Node)=>{if(n.attrs.id!==undefined){const id=n.attrs.id;assert(!ids.has(id),'duplicate-id');ids.add(id);}for(const c of n.children)checkIds(c);};
 if(defs.length){
  assert(allowGradient&&viewportWidth*viewportHeight<=262144&&defs.length===1&&Object.keys(defs[0].attrs).length===0&&defs[0].children.length>=1&&defs[0].children.length<=8,'unsupported-defs');
  checkIds(root);
  for(const g of defs[0].children){
   const a=g.attrs,linear=g.name==='linearGradient',fields=linear?['x1','y1','x2','y2']:['cx','cy','r','fx','fy'];
   assert(GRADIENTS.has(g.name)&&Object.keys(a).every(k=>k==='id'||k==='gradientUnits'||fields.includes(k))&&OWN(a,'id')&&/^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(a.id)&&g.children.length>=2&&g.children.length<=8&&(!twoStops||g.children.length===2),'unsupported-gradient');
   const units=a.gradientUnits??'objectBoundingBox';assert(units==='userSpaceOnUse'||units==='objectBoundingBox','unsupported-gradient-units');
   const legacy=linear&&units==='userSpaceOnUse'&&fields.every(k=>OWN(a,k)&&NUM_FULL.test(a[k]));
   extendedGradient||=!legacy;
   if(legacy){const [x1,y1,x2,y2]=fields.map(k=>num(a[k]));assert(x1!==x2||y1!==y2,'degenerate-gradient');}
   else {
    // SVG2 §14.2: implicit bbox units; bbox percentages and unitless fractions
    // have the same meaning. Preserve the authored server unchanged in every
    // recolor/replay, including non-square bbox elliptical radial gradients.
    // Restrict the added subset to the unit square / all-user-space numeric or
    // all-viewport-percent coordinates. No transforms, linked defs or CSS.
    const coord=(v:string)=>{const pct=v.endsWith('%'),n=num(pct?v.slice(0,-1):v);assert(!pct||n>=0&&n<=100,'gradient-percent-budget');assert(units!=='objectBoundingBox'||(n>=0&&n<=(pct?100:1)),'gradient-bbox-budget');return {v:pct?n/100:n,pct};};
    const keys=linear?fields:['cx','cy','r'],defaults=linear?['0%','0%','100%','0%']:['50%','50%','50%'];
    const values=keys.map((k,i)=>coord(a[k]??defaults[i]));
    assert(units!=='userSpaceOnUse'||values.every(v=>v.pct===values[0].pct),'mixed-gradient-coordinate-systems');
    if(linear){assert(values[0].v!==values[2].v||values[1].v!==values[3].v,'degenerate-gradient');}
    else {
     assert(values[2].v>0,'degenerate-gradient');
     // Admit concentric radials only (the default focal point is the center).
     // Explicit equal center coordinates are equivalent; fr, focal offset and
     // external/linked definitions remain out of scope.
     for(const [i,k] of ['fx','fy'].entries())if(OWN(a,k)){const v=coord(a[k]);assert(v.v===values[i].v&&(units==='objectBoundingBox'||v.pct===values[i].pct),'nonconcentric-gradient');}
    }
   }
   let last=-1,hex:string|undefined,lo=1,hi=0;const colors:string[]=[];
   const unit=(s:string)=>{assert(/^(?:0|1|0?\.\d{1,8}|1\.0{1,8})$/.test(s),'unsupported-gradient-fraction');const v=Number(s);assert(v>=0&&v<=1,'invalid-gradient-fraction');return v;};
   for(const stop of g.children){
    const sa=stop.attrs,ks=['offset','stop-color','stop-opacity'];
    const keysOk=twoStops?OWN(sa,'offset')&&OWN(sa,'stop-color')&&Object.keys(sa).every(k=>ks.includes(k)):Object.keys(sa).length===ks.length&&ks.every(k=>OWN(sa,k));
    assert(stop.name==='stop'&&!stop.children.length&&!stop.text&&keysOk,'unsupported-gradient-stop');
    const off=/^(?:0|[1-9]\d?|100)(?:\.\d{1,6})?%$/.test(sa.offset)?Number(sa.offset.slice(0,-1))/100:unit(sa.offset),opacity=unit(sa['stop-opacity']??'1'),rgb=color(sa['stop-color'],null);
    assert(rgb&&/^#[a-f0-9]{6}$/.test(rgb)&&(twoStops?opacity===1:!hex||hex===rgb)&&off>=0&&off<=1&&off>last,'mixed-or-unordered-gradient');
    if(last<0)assert(off===0,'missing-start-stop');hex=rgb;colors.push(rgb);last=off;lo=Math.min(lo,opacity);hi=Math.max(hi,opacity);
   }
   assert(hex&&last===1&&(twoStops?colors[0]!==colors[1]:hi>.5&&lo<hi),'weak-or-unvarying-gradient');
   gradients.set(a.id,{hex:colors[0],colors,stops:g.children,used:false});
  }
 }

 // A fractional leaf is explicit authoring evidence, not an inferred shade.
 // Only >50% source paint can pass the existing strong visibility test;
 // no fractional inherited/group opacity, percentages or CSS paint servers.
 function paintOpacity(v:string,leaf:boolean,previous?:number){
  try{return binaryOpacity(v,previous);}catch(e){
   if(!options.fractionalPaintOpacity||!leaf||!/^0?\.\d{1,8}$/.test(v))throw e;
   const n=Number(v);if(!(n>.5&&n<1))throw e;return n;
  }
 }
 function walk(node:Node,s:State,depth=0){
  const a={...node.attrs},n=node.name;
  if(strict){
   assert(a.style===undefined,'static-viewport-style');
   if(depth===0){
    for(const k of ['version','xmlns:xlink','xml:space','x','y'])if(OWN(a,k)){
     assert(k==='version'?['1.0','1.1'].includes(a[k]):k==='xmlns:xlink'?a[k]==='http://www.w3.org/1999/xlink':k==='xml:space'?['default','preserve'].includes(a[k]):/^(?:0|0px)$/.test(a[k]),'static-viewport-metadata');
     // Keep metadata in original AST serialization; only validated
     // non-paint attributes are omitted from this local semantic walk.
     delete a[k];
    }
   }
  }
  if(extendedGradient||twoStops)assert(a.style===undefined&&a.transform===undefined,'extended-gradient-style-or-transform');
  if(twoStops){
   // Default sRGB interpolation and entirely opaque authored paints only.
   // No CSS, inherited opacity, invisible commands, or transform widening.
   for(const k of ['opacity','fill-opacity','stroke-opacity'])if(OWN(a,k))assert(/^1(?:\.0+)?$/.test(a[k]),'two-stop-opaque-paints');
   if(OWN(a,'display'))assert(['inline','block'].includes(a.display),'two-stop-hidden-paint');
   if(OWN(a,'visibility'))assert(a.visibility==='visible','two-stop-hidden-paint');
  }if(n==='defs'){assert(depth===1&&defs[0]===node,'unsupported-defs');return;}for(const k of Object.keys(a))assert(PRESENT.has(k)||GEOMETRY[n].includes(k)||k==='id'||k==='style'||(depth===0&&k==='xmlns'),'unsupported-attribute');
  if(a.style!==undefined){const seen=new Set<string>();for(const decl of a.style.split(';')){if(!decl.trim())continue;const m=/^\s*([a-z-]+)\s*:\s*([^:;]+?)\s*$/.exec(decl);assert(m&&STYLE.has(m[1])&&!seen.has(m[1]),'unsupported-inline-style');seen.add(m[1]);a[m[1]]=m[2];}delete a.style;}
  if(n==='title'||n==='desc'){assert(!Object.keys(a).some(k=>k!=='id'),'unsupported-metadata-style');return;}
  for(const k of Object.keys(a))if(GEOMETRY[n].includes(k)&&!['d','points','viewBox','preserveAspectRatio'].includes(k))length(a[k],['width','height','r','rx','ry'].includes(k));
  if(n==='svg'&&a.preserveAspectRatio!==undefined)assert(/^(?:none|x(?:Min|Mid|Max)Y(?:Min|Mid|Max)(?:\s+(?:meet|slice))?)$/.test(a.preserveAspectRatio.trim()),'unsupported-aspect-policy');
  if(n==='path')params+=pathParams(a.d??'');if(n==='polygon'||n==='polyline'){const v=nums(a.points??'');assert(v.length%2===0&&v.length>=(n==='polygon'?6:4),'invalid-points');params+=v.length;}
  assert(params<=MAX_PARAMS,'geometry-budget');
  const st={...s};let gradientId:string|undefined;for(const k of ['fill','stroke'] as const)if(a[k]!==undefined){const ref=/^url\(#([A-Za-z][A-Za-z0-9_-]{0,31})\)$/.exec(a[k]);if(ref){assert(k==='fill'&&SHAPES.has(n)&&n!=='line'&&gradients.has(ref[1]),'unsupported-gradient-reference');gradientId=ref[1];st.fill=gradients.get(gradientId)!.hex;}else st[k]=color(a[k],st[k]);}
  if(a['fill-opacity']!==undefined)st.fillOpacity=paintOpacity(a['fill-opacity'].trim(),SHAPES.has(n),s.fillOpacity);
  if(a['stroke-opacity']!==undefined)st.strokeOpacity=paintOpacity(a['stroke-opacity'].trim(),SHAPES.has(n),s.strokeOpacity);
  const objectOpacity=a.opacity!==undefined&&!st.hidden?paintOpacity(a.opacity.trim(),SHAPES.has(n)):1;
  st.hidden=st.hidden||objectOpacity===0;
  if(a.display!==undefined){assert(['none','inline','block','inherit'].includes(a.display.trim()),'unsupported-display');st.hidden=st.hidden||a.display.trim()==='none';}
  if(a.visibility!==undefined){const v=a.visibility.trim();assert(['visible','hidden','collapse','inherit'].includes(v),'unsupported-visibility');if(v!=='inherit')st.visibility=v;}
  if(a['stroke-width']!==undefined&&a['stroke-width'].trim()!=='inherit')st.strokeWidth=length(a['stroke-width'],true);
  for(const [k,allowed] of [['fill-rule',['nonzero','evenodd','inherit']],['stroke-linecap',['butt','round','square','inherit']],['stroke-linejoin',['miter','round','bevel','inherit']]] as const)if(a[k]!==undefined)assert((allowed as readonly string[]).includes(a[k].trim()),'unsupported-presentation');
  for(const k of ['stroke-miterlimit','stroke-dashoffset'])if(a[k]!==undefined&&a[k].trim()!=='inherit')length(a[k],k==='stroke-miterlimit');
  if(a['stroke-dasharray']!==undefined&&!['none','inherit'].includes(a['stroke-dasharray'].trim())){const d=nums(a['stroke-dasharray'],64);assert(d.length&&d.some(x=>x>0)&&d.every(x=>x>=0),'invalid-dash');}
  if(a.transform!==undefined){st.matrix=multiply(s.matrix,transform(a.transform));st.transformed=true;}
  assert(gain*Math.max(1,...st.matrix.slice(0,4).map(Math.abs))<=10000,'viewport-transform-budget');
  if(SHAPES.has(n)&&!st.hidden&&st.visibility==='visible'){
   const fill=st.fillOpacity&&n!=='line'?st.fill:null,stroke=st.strokeOpacity&&st.strokeWidth?st.stroke:null;
   if(fill||stroke){
    fractionalPaintOpacity ||= !twoStops&&!!gradientId||objectOpacity<1||!!fill&&st.fillOpacity<1||!!stroke&&st.strokeOpacity<1;
    if(gradientId){assert(fill,'unused-gradient-fill');gradients.get(gradientId)!.used=true;}
    paints.push({node,fill,stroke,...(gradientId?{gradient:gradientId}:{}),rect:!gradientId&&n==='rect'&&!st.transformed&&!stroke&&fill&&st.fillOpacity===1&&objectOpacity===1?rectOf(a):undefined,fullyCovered:false,directRoot:depth===1});
   }
  }
  for(const child of node.children)walk(child,st,depth+1);
 }
 walk(root,{fill:'#000000',stroke:null,fillOpacity:1,strokeOpacity:1,strokeWidth:1,hidden:false,visibility:'visible',matrix:ID,transformed:false});
 assert(paints.length>0,'no-authored-paint');assert([...gradients.values()].every(g=>g.used),'unused-gradient');
 // Only strict analytic occlusion: an earlier rectangular fill entirely
 // inside a later opaque rect, both axis-aligned same root coordinates,
 // with >1 source-pixel clearance to prevent antialias fringe ambiguity.
 const pad=2*Math.max(vb[2]/viewportWidth,vb[3]/viewportHeight);
 for(let i=0;i<paints.length;i++){const a=paints[i].rect;if(!a)continue;for(let j=i+1;j<paints.length;j++){const b=paints[j].rect;if(b&&b.x+pad<=a.x&&b.y+pad<=a.y&&b.x+b.w-pad>=a.x+a.w&&b.y+b.h-pad>=a.y+a.h){paints[i].fullyCovered=true;break;}}}
 const map=new Map<string,V5AuthoredPaint>();for(const p of paints)for(const kind of ['fill','stroke'] as const){
  const hex=p[kind];if(!hex)continue;
  // A gradient references each explicit paint independently. Deduplicate
  // shared source keys exactly, never by RGB proximity.
  const sourceColors=twoStops&&kind==='fill'&&p.gradient?gradients.get(p.gradient)!.colors:[hex];
  for(const key of sourceColors){const o=map.get(key)??{sourceHex:key,fillCommands:0,strokeCommands:0,allCommandsCovered:true,firstRectangleHypothesis:false};o[kind==='fill'?'fillCommands':'strokeCommands']++;o.allCommandsCovered&&=p.fullyCovered;map.set(key,o);}
 }
 assert(map.size<=32,'paint-budget');const first=paints[0],r=first.rect;
 if(r&&first.directRoot&&first.fill){const cover=Math.max(0,Math.min(vb[0]+vb[2],r.x+r.w)-Math.max(vb[0],r.x))*Math.max(0,Math.min(vb[1]+vb[3],r.y+r.h)-Math.max(vb[1],r.y))/(vb[2]*vb[3]);const m=map.get(first.fill)!;m.firstRectangleHypothesis=cover>=.95&&m.fillCommands===1&&m.strokeCommands===0&&(ra.preserveAspectRatio==='none'||Math.abs(vb[2]/vb[3]/(viewportWidth/viewportHeight)-1)<.01);}
 return {width:viewportWidth,height:viewportHeight,paints:[...map.values()],canonical:serialize(root),pathParameters:params,...(fractionalPaintOpacity?{fractionalPaintOpacity:true as const}:{}),...(gradients.size?(twoStops?{opaqueTwoStopGradient:true as const}:{singleInkGradient:true as const}):{}),...(local?{localLeafUse:true as const}:{}),recolor(fn){const overrides=new Map<Node,{fill:string;stroke:string}>(),stopOverrides=new Map<Node,string>();for(const g of gradients.values()){if(twoStops){for(const [i,stop] of g.stops.entries()){const result=fn(g.colors[i]);assert(/^#[0-9a-f]{6}$/.test(result),'invalid-diagnostic-color');stopOverrides.set(stop,result);}}else{const result=fn(g.hex);assert(/^#[0-9a-f]{6}$/.test(result),'invalid-diagnostic-color');for(const stop of g.stops)stopOverrides.set(stop,result);}}for(const p of paints){const fill=p.gradient?'url(#'+p.gradient+')':p.fill?fn(p.fill):'none',stroke=p.stroke?fn(p.stroke):'none';assert((!!p.gradient||fill==='none'||/^#[0-9a-f]{6}$/.test(fill))&&(stroke==='none'||/^#[0-9a-f]{6}$/.test(stroke)),'invalid-diagnostic-color');overrides.set(p.node,{fill,stroke});}return serialize(root,overrides,stopOverrides);}};
}

/** Restricted opaque rect theorem: explicit integer geometry, exact uniform
 * viewport map, no overlap (including AA neighbor support), no hidden/implicit
 * paint, and a full native interior for every authored rectangle. Canonical
 * dimensions divide the original exactly; all edges land on integer pixels
 * at BOTH sizes. No source pixels or color clusters are used to infer roles. */
export function inspectV5DisjointRectInventory(raw:Uint8Array,maxSide=512):{width:number;height:number;canonicalWidth:number;canonicalHeight:number;paints:string[];rects:readonly {x:number;y:number;w:number;h:number;hex:string}[]}|undefined {
 if(raw.length>32768)return;
 const root=xml(raw),a=root.attrs;
 const int=(v:string|undefined)=>v!==undefined&&/^-?(?:0|[1-9][0-9]{0,5})$/.test(v)?Number(v):NaN;
 const w=int(a.width),h=int(a.height),v=(a.viewBox||'').trim().split(/[ ,]+/).map(int);
 if(Object.keys(a).length!==4||!['xmlns','width','height','viewBox'].every(k=>OWN(a,k))||
  ![w,h,...v].every(Number.isSafeInteger)||w<1||h<1||w>2048||h>2048||w*h>2097152||
  v.length!==4||v[2]<=0||v[3]<=0||w*v[3]!==h*v[2]||!Number.isInteger(maxSide)||maxSide<64||maxSide>1024||
  root.children.length<1||root.children.length>24)return;
 let d=1;while(d<=Math.max(w,h)&&!(w%d===0&&h%d===0&&Math.max(w,h)/d<=maxSide))d++;
 if(d>Math.max(w,h)||Math.min(w,h)/d<64)return;
 const cw=w/d,ch=h/d;
 const rects:{x:number;y:number;w:number;h:number;hex:string}[]=[];
 for(const node of root.children){
  const r=node.attrs;
  if(node.name!=='rect'||node.children.length||node.text||Object.keys(r).length!==5||
   !['x','y','width','height','fill'].every(k=>OWN(r,k))||!/^#[0-9a-fA-F]{6}$/.test(r.fill))return;
  const x=int(r.x),y=int(r.y),rw=int(r.width),rh=int(r.height);
  if(![x,y,rw,rh].every(Number.isSafeInteger)||rw<=0||rh<=0||x<v[0]||y<v[1]||x+rw>v[0]+v[2]||y+rh>v[1]+v[3])return;
  const [X,Y,W,H]=[(x-v[0])*cw/v[2],(y-v[1])*ch/v[3],rw*cw/v[2],rh*ch/v[3]];
  if(![X,Y,W,H].every(Number.isSafeInteger)||X<0||Y<0||X+W>cw||Y+H>ch||W<4||H<4)return;
  // Positive two-pixel canonical gap on at least one axis implies disjoint
  // native interiors with a strictly wider separation (d >= 1).
  if(rects.some(b=>!(X+W+2<=b.x||b.x+b.w+2<=X||Y+H+2<=b.y||b.y+b.h+2<=Y)))return;
  rects.push({x:X,y:Y,w:W,h:H,hex:r.fill.toLowerCase()});
 }
 const paints=[...new Set(rects.map(r=>r.hex))];
 if(paints.length>8)return;
 return {width:w,height:h,canonicalWidth:cw,canonicalHeight:ch,paints,rects};
}
