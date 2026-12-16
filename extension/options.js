/* Permissions are requested synchronously inside explicit user gestures. */
(function(){
  'use strict';
  const Core=window.JiraTrimCore;
  const find=id=>document.querySelector('[data-testid="'+id+'"]');
  const status=document.getElementById('status');
  let busy=false;
  async function send(payload){const result=await chrome.runtime.sendMessage({...payload,protocolVersion:2});if(result?.protocolVersion!==2 || result?.configVersion!==2)throw new Error('Jira Trim was updated. Reload this settings page and the extension.');if(!result?.ok){const error=new Error(result?.error||'Could not open settings.');error.conflict=result?.conflict===true;throw error;}return result;}
  async function get(){return Core.validateConfig((await send({type:'JIRA_TRIM_GET_CONFIG'})).config);}
  async function change(mutate){
    const expectedConfig=await get(),config=JSON.parse(JSON.stringify(expectedConfig));mutate(config);
    let result;
    try {result=await send({type:'JIRA_TRIM_SET_CONFIG',config:Core.validateConfig(config),expectedConfig});}
    catch(error){if(error.conflict)render(await get());throw error;}
    render(result.config);status.textContent='Saved.';
    return result.config;
  }
  async function action(work){
    if(busy)return;busy=true;
    try{await work();}catch(error){status.textContent=error.message;}finally{busy=false;}
  }
  function render(config){
    const list=find('trim-sites');list.replaceChildren();
    if(!config.sites.length){list.textContent='No approved sites yet. Add your first site above.';return;}
    for(const site of config.sites){
      const section=document.createElement('article');section.className='site';section.dataset.siteId=site.id;
      const title=document.createElement('h3');title.textContent=site.baseUrl;
      const controls=document.createElement('div');controls.className='row';
      const label=document.createElement('label');label.className='check';
      const enabled=document.createElement('input');enabled.type='checkbox';enabled.checked=site.enabled;enabled.dataset.testid='trim-site-enable';
      label.append(enabled,document.createTextNode('Enabled'));
      enabled.onchange=()=>{
        // Do not await storage before opening the native permission prompt.
        const permission=enabled.checked?chrome.permissions.request({origins:[new URL(site.baseUrl).origin+'/*']}):Promise.resolve(true);
        action(async()=>{if(!await permission){enabled.checked=false;throw new Error('Permission denied. The site remains disabled.');}await change(config=>{const target=config.sites.find(item=>item.id===site.id);if(target)target.enabled=enabled.checked;});});
      };
      const scope=document.createElement('span');scope.className='muted';scope.textContent=site.scope==='issues'?'All issue pages':'All pages';
      const remove=document.createElement('button');remove.textContent='Remove site';remove.dataset.testid='trim-site-remove';
      remove.onclick=()=>action(async()=>{
        const config=await change(config=>{config.sites=config.sites.filter(item=>item.id!==site.id);});
        const origin=new URL(site.baseUrl).origin;
        if(!config.sites.some(item=>new URL(item.baseUrl).origin===origin))await chrome.permissions.remove({origins:[origin+'/*']});
      });
      controls.append(label,scope,remove);section.append(title,controls);list.append(section);
      for(const profileName of ['compact','custom']){
      const profile=document.createElement('section');profile.dataset.testid='trim-profile';profile.dataset.profile=profileName;section.append(profile);
      const heading=document.createElement('h4');heading.textContent=profileName==='compact'?'Compact · manual rules + automatic empty fields':'Custom · manual rules only';profile.append(heading);
      const rules=document.createElement('ul');rules.className='rules';
      if(!site.profiles[profileName].rules.length){const empty=document.createElement('p');empty.className='muted';empty.textContent='No rules yet. Configure a page using the extension icon.';profile.append(empty);}
      for(const rule of site.profiles[profileName].rules){
        const row=document.createElement('li');row.className='rule';row.dataset.profile=profileName;row.dataset.ruleId=rule.id;
        const label=document.createElement('label');label.className='check';
        const toggle=document.createElement('input');toggle.type='checkbox';toggle.checked=rule.enabled;toggle.dataset.testid='trim-rule-enable';
        label.append(toggle,document.createTextNode(rule.label+' · '+(rule.mode==='heading'?'heading':'block')+(rule.condition==='empty'?' · when empty':'')));
        toggle.onchange=()=>action(()=>change(config=>{const target=config.sites.find(item=>item.id===site.id)?.profiles[profileName].rules.find(item=>item.id===rule.id);if(target)target.enabled=toggle.checked;}));
        const identity=document.createElement('code');identity.className='identity';identity.textContent=rule.locator.kind+': '+rule.locator.value+(rule.ancestors?' · parents: '+rule.ancestors:'');
        const remove=document.createElement('button');remove.textContent='Remove rule';remove.dataset.testid='trim-rule-remove';
        remove.onclick=()=>action(()=>change(config=>{const target=config.sites.find(item=>item.id===site.id);if(target)target.profiles[profileName].rules=target.profiles[profileName].rules.filter(item=>item.id!==rule.id);}));
        row.append(label,identity,remove);rules.append(row);
      }
      profile.append(rules);
      }
    }
  }
  document.getElementById('add-site').addEventListener('submit',event=>{
    event.preventDefault();if(busy)return;
    let baseUrl;
    try{baseUrl=Core.normalizeBase(find('trim-base-url').value);}catch(error){status.textContent=error.message;return;}
    const scope=find('trim-scope').value;
    const permission=chrome.permissions.request({origins:[new URL(baseUrl).origin+'/*']});
    action(async()=>{
      if(!await permission)throw new Error('Permission denied. The site was not added.');
      await change(config=>{
        if(config.sites.some(site=>site.baseUrl===baseUrl))throw new Error('This base URL has already been added.');
        config.sites.push({id:Array.from(crypto.getRandomValues(new Uint8Array(16)),byte=>byte.toString(16).padStart(2,'0')).join(''),baseUrl,enabled:true,scope,profiles:{compact:{rules:[]},custom:{rules:[]}}});
      });find('trim-base-url').value='';
    });
  });
  chrome.storage.onChanged.addListener((changes,area)=>{if(area==='local'&&changes.jiraTrimConfig&&!busy)get().then(render).catch(error=>status.textContent=error.message);});
  find('trim-shortcuts-settings').onclick=()=>chrome.tabs.create({url:'chrome://extensions/shortcuts'});
  chrome.commands.getAll().then(commands=>{find('trim-shortcut').textContent=commands.find(command=>command.name==='cycle-mode')?.shortcut || 'Unassigned';}).catch(()=>{find('trim-shortcut').textContent='Unavailable';});
  // Diagnostics have their own passive route. Never reuse popup state reads.
  const diagnosticTabs=find('trim-diagnostics-tabs'),diagnosticStatus=find('trim-diagnostics-status');
  const sessionOpen=find('trim-session-open'),sessionStatus=find('trim-session-status');
  const diagnosticStartButton=find('trim-diagnostics-start'),diagnosticStopButton=find('trim-diagnostics-stop'),diagnosticDownloadButton=find('trim-diagnostics-download'),diagnosticRefreshButton=find('trim-diagnostics-refresh');
  let diagnosticCapture=null,diagnosticRunning=false,diagnosticStopped=false,diagnosticBusy=false,diagnosticDeadline=null;
  function diagnosticControls(){
    sessionOpen.disabled=diagnosticBusy || diagnosticRunning || !diagnosticTabs.value;
    diagnosticTabs.disabled=diagnosticBusy || diagnosticRunning;
    diagnosticStartButton.disabled=diagnosticBusy || diagnosticRunning || !!diagnosticCapture && !diagnosticStopped || !diagnosticTabs.value;
    diagnosticStopButton.disabled=diagnosticBusy || !diagnosticCapture;
    diagnosticDownloadButton.disabled=diagnosticBusy || diagnosticRunning || !diagnosticCapture;
    diagnosticRefreshButton.disabled=diagnosticBusy || diagnosticRunning;
  }
  async function diagnosticAction(work){
    if(diagnosticBusy)return;diagnosticBusy=true;diagnosticControls();
    try{await work();}catch(error){clearTimeout(diagnosticDeadline);diagnosticRunning=false;diagnosticCapture=null;diagnosticStatus.textContent=error.message;}finally{diagnosticBusy=false;diagnosticControls();}
  }
  async function diagnosticList(){
    const result=await send({type:'JIRA_TRIM_DIAGNOSTICS_LIST'}),previous=diagnosticTabs.value;
    diagnosticTabs.replaceChildren();
    for(const [index,tab] of (result.tabs||[]).entries()){
      const option=document.createElement('option');option.value=String(tab.tabId);option.textContent='Tab '+(index+1)+' · '+tab.hostname;diagnosticTabs.append(option);
    }
    if(Array.from(diagnosticTabs.options).some(option=>option.value===previous))diagnosticTabs.value=previous;
    if(!diagnosticTabs.options.length)diagnosticStatus.textContent='No currently approved Jira tabs. Open an approved issue page, then refresh tabs.';
  }
  sessionOpen.onclick=()=>diagnosticAction(async()=>{
    sessionStatus.textContent='Opening the recorder on the approved tab…';
    try{
      await send({type:'JIRA_TRIM_SESSION_OPEN',tabId:Number(diagnosticTabs.value)});
      sessionStatus.textContent='Recorder opened. Start measurement in the Jira tab; opening it did not begin recording.';
    }catch(error){sessionStatus.textContent='Could not open the recorder. Reload the approved Jira tab and try again.';throw error;}
  });
  diagnosticTabs.onchange=diagnosticControls;
  diagnosticRefreshButton.onclick=()=>diagnosticAction(diagnosticList);
  diagnosticStartButton.onclick=()=>diagnosticAction(async()=>{
    const result=await send({type:'JIRA_TRIM_DIAGNOSTICS_START',tabId:Number(diagnosticTabs.value)});
    diagnosticCapture=result.capture;diagnosticRunning=true;diagnosticStopped=false;diagnosticStatus.textContent='Recording up to 30 seconds. Reproduce the problem in the Jira tab without opening the popup.';
    clearTimeout(diagnosticDeadline);diagnosticDeadline=setTimeout(()=>{diagnosticRunning=false;diagnosticStatus.textContent='Recording window ended. Download the report or click Stop before starting again.';diagnosticControls();},30000);
  });
  diagnosticStopButton.onclick=()=>diagnosticAction(async()=>{
    await send({type:'JIRA_TRIM_DIAGNOSTICS_STOP',capture:diagnosticCapture});clearTimeout(diagnosticDeadline);diagnosticRunning=false;diagnosticStopped=true;diagnosticStatus.textContent='Stopped. The report is ready to download.';
  });
  diagnosticDownloadButton.onclick=()=>diagnosticAction(async()=>{
    const result=await send({type:'JIRA_TRIM_DIAGNOSTICS_REPORT',capture:diagnosticCapture});
    if(result.recording){diagnosticRunning=true;diagnosticStatus.textContent='Still recording. Click Stop before downloading.';return;}
    diagnosticStopped=true;
    const url=URL.createObjectURL(new Blob([JSON.stringify(result.report)],{type:'application/json'})),anchor=document.createElement('a');
    try{anchor.href=url;anchor.download='jira-trim-diagnostics.json';document.body.append(anchor);anchor.click();}finally{anchor.remove();URL.revokeObjectURL(url);}
    diagnosticStatus.textContent='Downloaded censored JSON. Review it before sharing.';
  });
  window.addEventListener('pagehide',()=>clearTimeout(diagnosticDeadline));
  diagnosticAction(diagnosticList);
  get().then(render).catch(error=>status.textContent=error.message);
})();