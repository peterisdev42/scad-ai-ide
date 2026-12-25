import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import test from 'node:test';

const root=new URL('./',import.meta.url);
const originalHashes={
  'marketplace-light':'b03aff6d460fbd470baf83fc7331ca724da80c4b665b4c1b63b5dc6506b62f2f',
  'marketplace-dark':'39508c1da3d2fd8c7b85e96d8572f545fd34395e043fe82c442bf159c8da8780',
  'preview-light':'475d4e97b63eb4f00ac138661a37556d428cb54fb397f28157810e84ebf442af',
  'preview-dark':'06936d00a28ce049e14eeb50b274108eb3127c18197a895c220f4095eea39d2f'
};

test('all four original VS Code WebP screenshots are present and intact',()=>{
  for(const [name,sha] of Object.entries(originalHashes)){
    const bytes=readFileSync(new URL('assets/'+name+'.webp',root));
    assert.equal(bytes.toString('ascii',0,4),'RIFF',name);
    assert.equal(bytes.toString('ascii',8,12),'WEBP',name);
    assert.equal(bytes.toString('ascii',12,16),'VP8X',name);
    assert.equal(bytes.readUIntLE(24,3)+1,2048,name);
    assert.equal(bytes.readUIntLE(27,3)+1,1335,name);
    assert.equal(createHash('sha256').update(bytes).digest('hex'),sha,name+' differs from supplied original');
  }
});

test('product tour and installation guide use real screenshots with explicit light and dark sources',()=>{
  const html=readFileSync(new URL('index.html',root),'utf8');
  assert.doesNotMatch(html,/install-extension-guide\.svg/);
  const images=[...html.matchAll(/<img\b[^>]+data-theme-light="[^"]+"[^>]*>/g)].map(m=>m[0]);
  assert.equal(images.length,3);
  for(const [i,name] of ['marketplace','preview','marketplace'].entries()){
    const image=images[i];
    assert.ok(image.includes('src="./assets/'+name+'-light.webp"'),image);
    assert.ok(image.includes('data-theme-light="./assets/'+name+'-light.webp"'),image);
    assert.ok(image.includes('data-theme-dark="./assets/'+name+'-dark.webp"'),image);
    assert.match(image,/width="2048" height="1335"/);
    assert.match(image,/alt="[^"]+"/);
  }
  assert.match(html,/<iframe[^>]+data-demo-src="\.\/demo\/generated\/workbench\/index\.html"/);
});
