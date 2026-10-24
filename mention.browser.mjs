// Run against an isolated WhatsDash server on port 3107 after bun run build:
// ego-browser nodejs < mention.browser.mjs
const task=await taskSpace('WhatsDash inline mention completion'),page=task.page('p1');
await page.goto('http://127.0.0.1:3107');
await page.waitForFunction(()=>document.querySelector('#agent-input')?.shadowRoot?.querySelector('textarea'));
await page.evaluate(()=>{
  const fetchOriginal=window.fetch.bind(window);
  window.mentionRequests=[];
  window.mentionSlowCompleted=false;
  window.mentionUnexpectedMutation=false;
  window.fetch=async(url,options)=>{
    if(options?.method&&options.method!=='GET'){window.mentionUnexpectedMutation=true;return Response.json({error:'Unexpected mutation'},{status:500});}
    if(String(url).startsWith('/api/chats?')){
      const q=new URL(url,location.origin).searchParams.get('q')||'';
      window.mentionRequests.push(q);
      if(q==='slow'){await new Promise(resolve=>setTimeout(resolve,400));window.mentionSlowCompleted=true;}
      if(q==='failure')return Response.json({error:'Fixture failure'},{status:500});
      const chats=[{jid:'mention-alice',name:'Alice Adams',phone:'15551234'},{jid:'mention-alina',name:'Alina Brown',phone:''},{jid:'mention-arabic',name:'محمد علي',phone:''},{jid:'mention-contact',name:'Contact',phone:''}];
      return Response.json({chats:chats.filter(c=>(c.name+' '+c.phone).toLowerCase().includes(q.toLowerCase()))});
    }
    return fetchOriginal(url,options);
  };
});
await page.snapshot();
await page.click('#new-session');
const composer='textarea[placeholder="اسأل عن محادثاتك، أو اكتب @ لإضافة شخص…"]';
const fill=value=>page.fill(composer,value);
const suggestion=name=>page.waitForFunction(name=>!document.querySelector('#mention-ghost').hidden&&document.querySelector('#mention-ghost').getAttribute('aria-label')===name,name);
const check=async(fn,message)=>{if(!await page.evaluate(fn))throw new Error(message);};
await page.evaluate(()=>window.composerHeight=document.querySelector('.mention-composer').getBoundingClientRect().height);
await fill('Ask @Ali');await suggestion('Alice Adams');
await check(()=>document.querySelector('#mention-completion').textContent==='ce Adams'&&document.activeElement.id==='agent-input'&&!document.querySelector('#mention-picker')&&document.querySelector('.mention-composer').getBoundingClientRect().height===window.composerHeight,'Completion must be inline, without a list or layout expansion');
await page.keyboard.type('c');await suggestion('Alice Adams');
await check(()=>document.querySelector('#mention-completion').textContent==='e Adams','Ghost text must refine while typing');
await page.focus('input[placeholder="ابحث عن شخص أو رسالة"]');
await check(()=>document.querySelector('#mention-ghost').hidden,'Blur must hide the ghost');
await page.focus(composer);await suggestion('Alice Adams');
await page.keyboard.press('Tab');
await check(()=>document.querySelector('#agent-input').value==='Ask '&&document.querySelector('#context-chips').textContent.includes('Alice Adams')&&document.querySelector('#mention-ghost').hidden,'Tab must add only a tag and preserve the surrounding draft');
await fill('@Ali');await suggestion('Alina Brown');
await page.keyboard.press('Enter');
await check(()=>document.querySelector('#agent-input').value===''&&document.querySelector('#context-chips').textContent.includes('Alina Brown'),'Enter must add only a tag and clear the mention query');
await fill('@Nobody');await page.waitForFunction(()=>document.querySelector('#mention-status').textContent.includes('لا توجد'));
await page.keyboard.press('Enter');
await check(()=>document.querySelector('#agent-stop').hidden&&document.querySelector('#agent-input').value==='@Nobody','Empty results must not submit');
await page.click('#agent-send');
await check(()=>!window.mentionUnexpectedMutation&&document.querySelector('#mention-ghost').hidden,'Clicking Send must not submit an unresolved mention');
await page.focus(composer);
await page.keyboard.press('Escape');
await check(()=>document.querySelector('#mention-ghost').hidden,'Escape must dismiss suggestions');
await page.click('#new-session');
await fill('@slow');await page.waitForFunction(()=>window.mentionRequests.includes('slow'));
await fill('@Ali');await suggestion('Alice Adams');
await page.waitForFunction(()=>window.mentionRequests.includes('Ali'));
await page.waitForFunction(()=>window.mentionSlowCompleted);
await check(()=>document.querySelector('#mention-ghost').getAttribute('aria-label')==='Alice Adams','Stale responses must not overwrite current matches');
await page.click('#mention-ghost');
await check(()=>document.querySelector('#agent-input').value===''&&document.querySelector('#context-chips').textContent.includes('Alice Adams')&&document.activeElement.id==='agent-input','Tapping the ghost must add only a tag, clear the query, and keep composer focus');
await fill('@failure');await page.waitForFunction(()=>document.querySelector('#mention-status').textContent.includes('تعذر البحث'));
await page.click('#new-session');await fill('@Ali');await suggestion('Alice Adams');
await page.keyboard.press('Shift+Tab');
await check(()=>document.querySelector('#mention-ghost').hidden&&document.querySelector('#agent-input').value==='@Ali'&&!document.querySelector('#context-chips').children.length,'Shift+Tab must navigate without completing');
await fill('@Ali');await suggestion('Alice Adams');
await page.evaluate(()=>document.querySelector('#agent-input').shadowRoot.querySelector('textarea').select());
await page.keyboard.press('Tab');
await check(()=>document.querySelector('#agent-input').value==='@Ali'&&!document.querySelector('#context-chips').children.length,'Selecting the draft must invalidate completion before Tab');
await fill('@Con');await suggestion('Contact');
await check(()=>document.querySelector('#mention-completion').textContent==='tact'&&document.querySelector('#mention-status').textContent.includes('Contact')&&document.querySelector('#mention-status').textContent.includes('Tab'),'Customer names must remain untranslated and keyboard help must be announced');
await fill('Plain draft');await page.click('#mention-button');
await check(()=>document.querySelector('#agent-input').value==='Plain draft @'&&document.activeElement.id==='agent-input','Mention button must start inline completion');
await page.keyboard.press('Escape');
await fill('اسأل @مح');await suggestion('محمد علي');
await check(()=>document.querySelector('#mention-completion').textContent==='مد علي'&&document.querySelector('#mention-ghost').style.direction==='rtl','Arabic completion must follow RTL text');
await page.screenshot({path:'/var/folders/2q/1rqmfh096px8z_t_bpn660dr0000gn/T/opencode/whatsdash-inline-mention-desktop.png'});
await page.cdp('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
await fill('@Ali');await suggestion('Alice Adams');
await check(()=>{
  const ghost=document.querySelector('#mention-ghost').getBoundingClientRect(),input=document.querySelector('#agent-input').shadowRoot.querySelector('textarea').getBoundingClientRect();
  return ghost.width>0&&ghost.left>=input.left-1&&ghost.right<=input.right+1&&ghost.top>=input.top-1&&ghost.bottom<=input.bottom+1&&document.documentElement.scrollWidth<=innerWidth;
},'Ghost completion must remain inside the mobile composer without overflow');
await page.screenshot({path:'/var/folders/2q/1rqmfh096px8z_t_bpn660dr0000gn/T/opencode/whatsdash-inline-mention-mobile.png'});
await page.cdp('Emulation.clearDeviceMetricsOverride');
console.log('PASS: inline-only ghost, live refinement, Tab/Enter, tap acceptance, selected-chat exclusion, empty/error states, stale responses, Escape, Shift+Tab, mention button, Arabic RTL, mobile bounds');
await task.finish({keep:[]});
