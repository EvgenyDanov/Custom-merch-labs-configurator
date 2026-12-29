import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mapV4ReferencePalette} from '../../shared/screenV4Result';
import {screenSourceInks} from '../../shared/screenAnalysis';
const palette=[{rgb:[255,255,255] as const,coverage:20},{rgb:[210,40,44] as const,coverage:80},{rgb:[245,229,201] as const,coverage:10}];
const o={fabricHex:'#ffffff',technology:'plastisol' as const,maxForms:6,book:[{hex:'#ffffff',name:'White'},{hex:'#d2282c',name:'Red'},{hex:'#f5e5c9',name:'Cream'}]};
test('V4 mapping counts white once on colored cloth, cream separately, white on white as ink',()=>{
 const white=mapV4ReferencePalette(palette,o,true,100),dark=mapV4ReferencePalette(palette,{...o,fabricHex:'#191919'},true,100);
 assert.equal(white.inks.length,3);assert.equal(dark.inks.length,3);assert.equal(dark.inks[0].role,'underbase');assert.equal(dark.inks[0].whiteArtwork?.sourceHex,'#ffffff');assert.equal(screenSourceInks(dark.inks).length,3);assert.equal(white.inks.filter(x=>x.role==='underbase').length,0);
 const noWhite=mapV4ReferencePalette(palette.slice(1),{...o,fabricHex:'#191919'},true,100);assert.equal(noWhite.inks.length,3);assert.equal(noWhite.inks[0].whiteArtwork,undefined);
});
test('V4 does not clamp source palette to equipment limit or confuse uncertainty with a form-limit warning',()=>{
 const a=mapV4ReferencePalette(palette,{...o,maxForms:2},true,99),b=mapV4ReferencePalette(palette,{...o,maxForms:2},false,99);
 assert.equal(a.inks.length,3);assert.equal(b.inks.length,3);assert.ok(a.reviewCodes?.includes('form-limit'));assert.ok(!a.formCountsUnconfirmed);assert.ok(b.formCountsUnconfirmed);assert.ok(!b.reviewCodes?.includes('form-limit'));
});
test('V4 counts actual discharge white and never silently treats matching opaque fabric as transparent',()=>{
 const a=mapV4ReferencePalette(palette,{...o,technology:'discharge',fabricHex:'#191919'},true,100);assert.equal(a.inks.length,3);assert.equal(a.inks.filter(x=>x.role==='underbase').length,0);
 const b=mapV4ReferencePalette([{rgb:[25,25,25],coverage:10},{rgb:[210,40,44],coverage:90}],{...o,fabricHex:'#191919'},true,100);assert.ok(b.reviewCodes?.includes('fabric'));assert.equal(b.inks.length,3);
});

test('Malformed or duplicate V4 palette cannot silently become a smaller automatic quote',()=>{for(const p of [[{rgb:[210,40,44] as const,coverage:0}], [...palette,{rgb:[40,68,NaN] as const,coverage:10}], [...palette,{rgb:[210.1,40.1,44.1] as const,coverage:10}]])assert.equal(mapV4ReferencePalette(p,o,true,100).formCountsUnconfirmed,true);assert.equal(mapV4ReferencePalette(palette,{...o,maxForms:NaN},true,NaN).status,'manual');});
