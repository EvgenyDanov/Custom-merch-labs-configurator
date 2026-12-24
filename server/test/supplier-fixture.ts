/** Synthetic ColorExpert records only: no supplier source files or production color codes. */
export function fakeColorExpertRecord(name:string, reflectance:number, pad=true) {
  const values=Array(31).fill(reflectance);
  return {
    name,lab_data_l:reflectance===100?100:reflectance===0?0:50,
    lab_data_a:0,lab_data_b:0,lab_light_source:4,lab_angle:10,
    spectral_info: JSON.stringify({
      json_version:'1.0',lab_only:false,wave_start:400,wave_interval:10,wave_number:31,
      spectral_data:pad?[0,0,0,0,...values,...Array(8).fill(0)]:values,
    }),
  };
}

export function fakeColorExpert(rows:unknown, trailer='1'):Buffer {
  return Buffer.from(Buffer.from(JSON.stringify(rows),'utf8').toString('base64')+'\n'+trailer,'utf8');
}
