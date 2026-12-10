const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
function walk(dir) { return fs.readdirSync(dir, {withFileTypes:true}).flatMap(e => e.isDirectory() ? walk(path.join(dir,e.name)) : [path.join(dir,e.name)]); }
const files=walk('extension');
const manifest=JSON.parse(fs.readFileSync('extension/manifest.json','utf8'));
if (manifest.manifest_version !== 3) throw new Error('MV3 required');
if (manifest.host_permissions?.length) throw new Error('Host access must be optional');
for(const f of files) {
 if(f.endsWith('.js')) execFileSync(process.execPath,['--check',f]);
 const text=fs.readFileSync(f,'utf8');
 if(/\beval\s*\(|new Function\s*\(/.test(text)) throw new Error('Unsafe executable code: '+f);
 if(/\bfetch\s*\(|new XMLHttpRequest|sendBeacon\s*\(|new WebSocket/.test(text)) throw new Error('Unexpected runtime network call: '+f);
 if(/ajs-atlassian-account-id|ajs-cloud-id|ajs-remote-user-fullname/i.test(text)) throw new Error('Private fixture contamination: '+f);
}
for(const f of [manifest.background?.service_worker,manifest.action?.default_popup,manifest.options_page,manifest.options_ui?.page].filter(Boolean)) if(!fs.existsSync(path.join('extension',f))) throw new Error('Missing entry: '+f);
console.log(`Checked ${files.length} extension files: syntax, MV3, optional hosts, no runtime network/eval, no private input markers.`);
