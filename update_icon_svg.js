import fs from 'fs';
const newImg = fs.readFileSync('workspace/downloads/neuron-logo.png');
const base64 = newImg.toString('base64');
let svg = fs.readFileSync('src/http/web/icon.svg', 'utf8');
svg = svg.replace(/<image[^>]*href="data:image\/png;base64,[^"]*"/, `<image href="data:image/png;base64,${base64}" width="512" height="512" preserveAspectRatio="xMidYMid slice"/>`);
fs.writeFileSync('src/http/web/icon.svg', svg);
console.log('Updated icon.svg with new image');