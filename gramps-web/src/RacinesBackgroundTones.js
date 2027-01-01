/*
The tones of a picture: its darkest and lightest tones and its average
colour. Pure arithmetic on RGBA pixels, shared by the import of a photo and by
the tool that makes the wallpapers (tools/fonds-ecran).
*/

function toHex(rgb) {
  return `#${rgb
    .map(v => Math.round(v).toString(16).padStart(2, '0'))
    .join('')}`
}

function lightness([r, g, b]) {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

// `low` and `high` are the colours that 2 % of the picture is darker and
// lighter than: a few stray pixels do not count
export function measureTones(data) {
  const pixels = []
  const sum = [0, 0, 0]
  for (let i = 0; i + 3 < data.length; i += 4) {
    const rgb = [data[i], data[i + 1], data[i + 2]]
    pixels.push(rgb)
    rgb.forEach((v, c) => {
      sum[c] += v
    })
  }
  if (!pixels.length) {
    return {low: '#000000', high: '#ffffff', average: '#808080'}
  }
  pixels.sort((a, b) => lightness(a) - lightness(b))
  const at = share => pixels[Math.round(share * (pixels.length - 1))]
  return {
    low: toHex(at(0.02)),
    high: toHex(at(0.98)),
    average: toHex(sum.map(v => v / pixels.length)),
  }
}
