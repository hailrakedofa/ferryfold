import { readFileSync,writeFileSync,mkdirSync } from 'node:fs';
const root=new URL('../',import.meta.url);
function read(path){return readFileSync(new URL(path,root),'utf8');}
let html=read('src/index.html');
for(const [marker,path] of [['CSS','src/style.css'],['CORE','src/core.js'],['UI','src/ui.js']])
  html=html.replace('/* '+marker+' */',()=>read(path));
mkdirSync(new URL('dist/',root),{recursive:true});
writeFileSync(new URL('dist/Ferryfold.html',root),html);
