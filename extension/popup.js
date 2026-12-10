'use strict';
const configure=document.querySelector('[data-testid="trim-configure"]');
const status=document.getElementById('status');
(async()=>{
  try {
    const [result,tabs]=await Promise.all([chrome.runtime.sendMessage({type:'JIRA_TRIM_GET_CONFIG'}),chrome.tabs.query({active:true,currentWindow:true})]);
    const allowed=result?.ok && result.config.sites.some(site=>JiraTrimCore.matchesSite(site,tabs[0]?.url));
    status.textContent=allowed?'Выберите, что скрыть на этой странице.':'Сначала разрешите сайт в настройках. По умолчанию сайты не разрешены.';
  } catch {status.textContent='Откройте настройки, чтобы разрешить сайт.';}
})();
configure.addEventListener('click',async()=>{
  configure.disabled=true;
  try {
    const result=await chrome.runtime.sendMessage({type:'JIRA_TRIM_EDIT'});
    if(!result?.ok)throw new Error(result?.error||'Не удалось открыть редактор.');
    window.close();
  } catch(error) {status.textContent=error.message;configure.disabled=false;}
});
document.getElementById('options').onclick=()=>chrome.runtime.openOptionsPage();
