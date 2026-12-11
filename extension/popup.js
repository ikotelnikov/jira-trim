'use strict';
const find=id=>document.querySelector('[data-testid="'+id+'"]');
const configure=find('trim-configure'),status=document.getElementById('status');
const modeIds={compact:'compact',custom:'custom',showAll:'show-all'};
let sequence=0;
async function send(payload){
  const result=await chrome.runtime.sendMessage({...payload,protocolVersion:2});
  if(result?.protocolVersion!==2 || result?.configVersion!==2)throw new Error('Jira Trim was updated. Reload the extension and this page.');
  if(!result.ok)throw new Error(result.error||'Could not reach this Jira tab. Reload it and try again.');
  return result;
}
function render(state){
  for(const [mode,id] of Object.entries(modeIds)){
    const button=find('trim-mode-'+id);button.disabled=!state.allowed;button.setAttribute('aria-selected',String(!!state.allowed && mode===state.mode));
  }
  find('trim-mode-cycle').disabled=!state.allowed;
  find('trim-current-mode').textContent=state.allowed?({compact:'Compact',custom:'Custom',showAll:'Show all'}[state.mode]+' · this tab only'):'';
  status.textContent=state.allowed?'Choose a mode or configure its list.':'Approve this site in Settings first. No sites are approved by default.';
}
async function update(payload={type:'JIRA_TRIM_GET_ACTIVE_STATE'}){
  const current=++sequence;
  try {const result=await send(payload);if(current===sequence)render(result);}
  catch(error){if(current===sequence){render({allowed:false});status.textContent=error.message;}}
}
for(const [mode,id] of Object.entries(modeIds))find('trim-mode-'+id).onclick=()=>update({type:'JIRA_TRIM_SET_MODE',mode});
find('trim-mode-cycle').onclick=()=>update({type:'JIRA_TRIM_CYCLE_MODE'});
configure.addEventListener('click',async()=>{
  configure.disabled=true;
  try {await send({type:'JIRA_TRIM_EDIT'});window.close();}
  catch(error){status.textContent=error.message;configure.disabled=false;}
});
chrome.runtime.onMessage.addListener((message,sender)=>{
  if(sender.id===chrome.runtime.id && typeof sender.url==='string' && sender.url.startsWith(chrome.runtime.getURL('')) && message.protocolVersion===2 && message.type==='JIRA_TRIM_ACTIVE_STATE_CHANGED')update();
});
window.addEventListener('focus',()=>update());
document.getElementById('options').onclick=()=>chrome.runtime.openOptionsPage();
find('trim-shortcuts-settings').onclick=()=>chrome.tabs.create({url:'chrome://extensions/shortcuts'});
chrome.commands.getAll().then(commands=>{find('trim-shortcut').textContent=commands.find(command=>command.name==='cycle-mode')?.shortcut || 'Unassigned';}).catch(()=>{find('trim-shortcut').textContent='Unavailable';});
update();
