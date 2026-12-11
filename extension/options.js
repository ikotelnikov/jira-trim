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
  get().then(render).catch(error=>status.textContent=error.message);
})();