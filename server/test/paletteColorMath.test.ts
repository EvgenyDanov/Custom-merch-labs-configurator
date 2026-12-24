import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  type RGB, parsePaletteHex, rgbToPaletteHex,
  paletteRgbToHsv, paletteHsvToRgb, paletteRgbToLab, paletteLabToRgb,
  paletteRgbToCmyk, paletteCmykToRgb,
} from '../../web/src/paletteColorMath';

const near=(a:number,b:number,tolerance=.02)=>assert.ok(Math.abs(a-b)<tolerance,`${a} vs ${b}`);
test('HEX parser accepts full six-digit RGB and rejects incomplete/malformed values',()=>{
  assert.deepEqual(parsePaletteHex(' A80909 '),[168,9,9]);
  assert.equal(rgbToPaletteHex(parsePaletteHex('#A80909')!), '#a80909');
  for(const s of ['#abc','#11111111','rgba(0,0,0,1)','-00111','#GG0000','abcde','']) assert.equal(parsePaletteHex(s),undefined);
});
test('HSB handles primary hues, wrapping hue and grayscale remembered hue',()=>{
  assert.deepEqual(paletteRgbToHsv([255,0,0]),[0,100,100]);
  assert.deepEqual(paletteHsvToRgb([360,100,100]),[255,0,0]);
  assert.deepEqual(paletteHsvToRgb([120,100,100]),[0,255,0]);
  assert.deepEqual(paletteHsvToRgb([240,100,100]),[0,0,255]);
  assert.deepEqual(paletteRgbToHsv([0,0,0],123),[123,0,0]);
  assert.equal(paletteRgbToHsv([128,128,128],37)[0],37);
});
test('D65/2° Lab from sRGB matches reference values with out-of-gamut clipping',()=>{
  assert.deepEqual(paletteRgbToLab([0,0,0]),[0,0,0]);
  paletteRgbToLab([255,255,255]).forEach((value,i)=>near(value,[100,0,0][i]));
  paletteRgbToLab([255,0,0]).forEach((value,i)=>near(value,[53.24,80.09,67.20][i]));
  paletteRgbToLab([0,255,0]).forEach((value,i)=>near(value,[87.73,-86.18,83.18][i]));
  paletteRgbToLab([0,0,255]).forEach((value,i)=>near(value,[32.30,79.19,-107.86][i]));
  assert.equal(paletteLabToRgb([50,127,-128]).clipped,true);
  assert.equal(paletteLabToRgb([50,0,0]).clipped,false);
});
test('All editable model conversions roundtrip representative canonical RGB swatches',()=>{
  const samples:RGB[]=[[0,0,0],[255,255,255],[168,9,9],[119,63,75],[19,128,200],[255,255,0],[0,255,255],[255,0,255],[254,1,128],[128,128,128]];
  for(const rgb of samples){
    assert.deepEqual(paletteHsvToRgb(paletteRgbToHsv(rgb)),rgb);
    const lab=paletteLabToRgb(paletteRgbToLab(rgb));
    assert.deepEqual(lab.rgb,rgb);
    assert.equal(lab.clipped,false);
    assert.deepEqual(paletteCmykToRgb(paletteRgbToCmyk(rgb)),rgb);
  }
  assert.deepEqual(paletteRgbToCmyk([0,0,0]),[0,0,0,100]);
  assert.deepEqual(paletteRgbToCmyk([255,0,0]),[0,100,100,0]);
  assert.deepEqual(paletteCmykToRgb([0,0,0,0]),[255,255,255]);
});
