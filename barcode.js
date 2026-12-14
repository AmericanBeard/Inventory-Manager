// Code 128 (set B) barcode encoder. No dependencies, works offline.
// code128(text) -> array of module widths, starting with a bar: [bar, space, bar, space, ...]
const CODE128 = ('212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 ' +
  '221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 ' +
  '221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 ' +
  '212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 ' +
  '231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 ' +
  '231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 ' +
  '314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 ' +
  '112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 ' +
  '111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 ' +
  '214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 ' +
  '114131 311141 411131 211412 211214 211232').split(' ');
const CODE128_STOP = '2331112';

function code128(text) {
  const vals = [];
  for (const ch of String(text)) {
    const c = ch.charCodeAt(0);
    if (c < 32 || c > 126) throw new Error('Barcode text can only use plain letters, numbers and symbols');
    vals.push(c - 32);
  }
  let sum = 104; // Start B
  vals.forEach((v, i) => { sum += v * (i + 1); });
  const codes = [104, ...vals, sum % 103];
  const pattern = codes.map(v => CODE128[v]).join('') + CODE128_STOP;
  return [...pattern].map(Number);
}

// Draw bars into an SVG <g> string. x,y,w,h is the box the bars fill (quiet zone included).
function barcodeBars(text, x, y, w, h) {
  const widths = code128(text);
  const total = widths.reduce((a, b) => a + b, 0) + 20; // 10-module quiet zone each side
  const m = w / total;
  let pos = x + 10 * m, out = '';
  widths.forEach((wd, i) => {
    if (i % 2 === 0) out += '<rect x="' + pos.toFixed(2) + '" y="' + y + '" width="' + (wd * m).toFixed(2) + '" height="' + h + '"/>';
    pos += wd * m;
  });
  return '<g fill="#000" shape-rendering="crispEdges">' + out + '</g>';
}
