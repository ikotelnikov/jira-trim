const fs = require('node:fs');
const path = require('node:path');
const {execFileSync}=require('node:child_process');
execFileSync(process.execPath,['scripts/check.cjs'],{stdio:'inherit'});
fs.mkdirSync('dist',{recursive:true});
const version=JSON.parse(fs.readFileSync('extension/manifest.json','utf8')).version;
const output=path.resolve('dist',`jira-trim-${version}.zip`);
// Python's standard-library ZIP writer keeps the runtime package dependency-free.
execFileSync('python3',['-c',`import pathlib,zipfile,sys
root=pathlib.Path('extension')
with zipfile.ZipFile(sys.argv[1],'w',zipfile.ZIP_DEFLATED) as z:
 for p in sorted(root.rglob('*')):
  if p.is_file(): z.write(p,p.relative_to(root))
 z.write('LICENSE','LICENSE')
 z.write('PRIVACY.md','PRIVACY.md')
`,output],{stdio:'inherit'});
console.log(output);
