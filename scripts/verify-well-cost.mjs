import fs from "node:fs";
import path from "node:path";
const files=[
["src/pages/well-pump-replacement/index.astro","/well-pump-replacement/","well-pump-replacement/index.html"],
["src/pages/index.astro","/","index.html"],
["src/pages/kissimmee-well-pump-replacement/index.astro","/kissimmee-well-pump-replacement/","kissimmee-well-pump-replacement/index.html"],
["src/pages/poinciana-well-pump-replacement/index.astro","/poinciana-well-pump-replacement/","poinciana-well-pump-replacement/index.html"],
["src/layouts/Base.astro",null,null]
];
const origin="https://dejoski.github.io/central-florida-well-pros";
const normalize=s=>s.replace(/\\u([0-9a-f]{4})/gi,(_,x)=>String.fromCharCode(parseInt(x,16)))
  .replace(/&amp;/g,"&").replace(/&#39;|&apos;/g,"'").replace(/&quot;/g,'"')
  .replace(/&nbsp;/g," ").replace(/\s+/g," ").trim();
const forbidden=s=>[...s.matchAll(/\$\s*(?:1,?900|150)(?!\d|,\d)/g)].length;
// For other pages only check the three old shared-layout statements; do not
// forbid unrelated documented or illustrative amounts on unrelated routes.
const sharedForbidden=s=>[...s.matchAll(/Around\s+\$1,900\s+(?:—|&mdash;)\s+typical|Most Central Florida homeowners pay around\s+\$1,900|The\s+\$1,900\s+job, quoted straight/gi)].length;
const exactPair=(faq,html)=>{
  const pairs=[...html.matchAll(/<h3(?:\s[^>]*)?>([^<]+)<\/h3>\s*<p(?:\s[^>]*)?>([^<]+)<\/p>/g)];
  return faq.mainEntity.every(q=>pairs.some(p=>normalize(p[1])===normalize(q.name)&&normalize(p[2])===normalize(q.acceptedAnswer.text)));
};
function sourceChecks(read) {
  return files.flatMap(([path,route])=>{
    const html=read(path), c=forbidden(html), out=[{test:path+" unsupported literal count",pass:c===0,detail:c}];
    if(route===null) return out;
    const base=html.split("\n").find(x=>x.startsWith("<Base "));
    if(!base) throw Error(path+": base layout missing");
    const start=base.indexOf("schema={"), end=base.lastIndexOf("}>");
    if(start<0||end<=start) throw Error(path+": schema format changed");
    const schemas=JSON.parse(base.slice(start+8,end));
    const faq=schemas.find(x=>x["@type"]==="FAQPage"), service=schemas.find(x=>x["@type"]==="Service");
    const desc=base.match(/description="([^"]+)"/)?.[1], canonical=base.match(/canonicalPath="([^"]+)"/)?.[1];
    out.push({test:path+" FAQ parity",pass:!!faq&&exactPair(faq,html)});
    out.push({test:path+" Service/description parity",pass:!!desc&&!!service&&normalize(desc)===normalize(service.description)});
    out.push({test:path+" route preserved",pass:canonical===route});
    return out;
  });
}
function builtChecks(html,route) {
  const schemas=[...html.matchAll(/<script type="application\/ld\+json">([^<]+)<\/script>/g)].map(x=>JSON.parse(x[1]));
  const faq=schemas.find(x=>x["@type"]==="FAQPage"), service=schemas.find(x=>x["@type"]==="Service");
  const desc=html.match(/<meta name="description" content="([^"]+)"/)?.[1],
    og=html.match(/<meta property="og:description" content="([^"]+)"/)?.[1],
    canonical=html.match(/<link rel="canonical" href="([^"]+)"/)?.[1];
  const n=forbidden(html);
  return [{test:route+" generated unsupported literals",pass:n===0,detail:n},
    {test:route+" generated FAQ parity",pass:!!faq&&exactPair(faq,html)},
    {test:route+" generated description/OG/Service parity",pass:!!desc&&!!og&&!!service&&normalize(desc)===normalize(og)&&normalize(desc)===normalize(service.description)},
    {test:route+" generated canonical",pass:canonical===origin+route}];
}
const read=p=>fs.readFileSync(p,"utf8");
function walk(root){
  return fs.readdirSync(root,{withFileTypes:true}).flatMap(e=>{
    const p=path.join(root,e.name);
    return e.isDirectory()?walk(p):[p];
  });
}
let tests;
if(process.argv[2]==="--source"){
  tests=sourceChecks(read);
  const controls=[["$1,900, quoted",1],["$150 pressure",1],["$1500 or $1,900,000",0],["$1900 average",1],["$125 and $195–$225",0]];
  tests.push(...controls.map(([s,n])=>({test:"literal detector control",pass:forbidden(s)===n})));
  tests.push({test:"unrelated $150 diagnostic fee is not a shared-layout assertion",pass:sharedForbidden("A provider advertises a $150 diagnostic fee.")===0});
  tests.push({test:"old shared-layout statement is detected",pass:sharedForbidden("Most Central Florida homeowners pay around $1,900 for a standard submersible pump.")===1});
  for(const file of ["src/pages/kissimmee-well-pump-replacement/index.astro","src/pages/poinciana-well-pump-replacement/index.astro"]){
    tests.push({test:file+" existing distinct FAQ range preserved",pass:normalize(read(file)).includes("$1,500–$2,500")});
  }
}else if(process.argv[2]==="--built"){
  tests=files.filter(([,route])=>route!==null)
    .flatMap(([,route,file])=>builtChecks(read(path.join("dist",file)),route));
  for(const file of walk("dist").filter(p=>p.endsWith(".html"))){
    const n=sharedForbidden(read(file));
    tests.push({test:file+" shared layout unsupported literals",pass:n===0,detail:n});
  }
}else throw Error("Expected --source or --built");
for(const r of tests) console.log((r.pass?"PASS ":"FAIL ")+r.test+(r.detail===undefined?"":" ["+r.detail+"]"));
if(tests.some(r=>!r.pass))process.exitCode=1;
