// LifeOS Integration Engine v1.5.0
const IntegrationEngine = {version:'1.5.0', history:null, historyPromise:null, generation:0, profilePromise:null, profileGeneration:0};
const XPJournal = {items:[], offset:0, hasMore:false, busy:false, filter:'all', request:0};
const engineOriginalHistory = rpgLoadHistory;
rpgLoadHistory = async function(){
  const e=IntegrationEngine;
  if(e.history) return e.history;
  if(e.historyPromise) return e.historyPromise;
  const generation=e.generation;
  const promise=engineOriginalHistory().then(items=>{
    if(generation!==e.generation) return rpgLoadHistory();
    e.history=items; return items;
  }).finally(()=>{if(e.historyPromise===promise)e.historyPromise=null;});
  e.historyPromise=promise; return promise;
};
function invalidateEngineHistory(){
  const e=IntegrationEngine;
  e.generation++; e.history=null; e.historyPromise=null;
  e.profileGeneration++; e.profilePromise=null;
  RPG.profile=null; QuestEngine.profile=null;
}
function engineNode(tag,cls,text){const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;}
function engineButton(text,fn){const b=engineNode('button','rpg-refresh',text);b.type='button';b.onclick=fn;return b;}
async function engineProfile(){
  const e=IntegrationEngine;
  if(e.profilePromise)return e.profilePromise;
  const generation=e.profileGeneration;
  const promise=api('getCharacterProfile').then(profile=>{
    if(generation!==e.profileGeneration)return engineProfile();
    RPG.profile=profile;updateRPGHome();return profile;
  }).finally(()=>{if(e.profilePromise===promise)e.profilePromise=null;});
  e.profilePromise=promise;return promise;
}
refreshCharacterHome=async function(){
  if(!LifeOS.initialized)return;
  try{await engineProfile();if(LifeOS.currentScreen==='character')renderRPGProfile();}
  catch(error){console.error('XP profile:',error);const n=document.querySelector('#screen-home .level-row .muted');if(n&&!RPG.profile)n.textContent='XP недоступен';}
};
openCharacter=async function(force=false){
  setupRPGScreen();showScreen('character');
  const content=document.getElementById('rpg-content');
  if(RPG.profile&&!force){renderRPGProfile();return;}
  content.textContent='Загрузка персонажа...';
  try{await engineProfile();if(LifeOS.currentScreen==='character')renderRPGProfile();}
  catch(error){if(LifeOS.currentScreen==='character'){content.textContent=error.message;content.append(engineButton('Повторить',()=>openCharacter(true)));}}
};
const engineOriginalRender=renderRPGProfile;
renderRPGProfile=function(){
  if(!RPG.profile)return;
  engineOriginalRender();
  const content=document.getElementById('rpg-content');
  const card=engineNode('div','rpg-card');
  card.append(engineNode('div','rpg-title','Квесты и награды'));
  card.append(engineNode('p','rpg-meta','Опыт за квесты: '+RPG.profile.questXP+' XP'));
  card.append(engineNode('p','rpg-meta','Выполнено квестов: '+RPG.profile.completedQuests));
  card.append(engineButton('Квесты',()=>openModule('Quests')),engineButton('Журнал опыта',()=>openXPJournal()));
  content.append(card);
};
function updateQuestHome(){
  const p=QuestEngine.profile;if(!p)return;
  setText('quest-home-progress',p.completed+' / '+p.total);
  setText('quest-home-xp','+'+p.currentXP+' XP');
}
async function refreshQuestHome(){
  if(!LifeOS.initialized)return;
  const generation=IntegrationEngine.generation;
  try{const items=await rpgLoadHistory();if(generation!==IntegrationEngine.generation)return;
    QuestEngine.profile=calculateQuests(items,new Date(),LifeOS.user?.timezone||'Europe/Moscow');updateQuestHome();
    if(LifeOS.currentScreen==='quests')renderQuests();
  }catch(error){console.error('Quests:',error);}
}
const engineOriginalQuests=openQuests;
openQuests=async function(){await engineOriginalQuests();updateQuestHome();};
function setupXPJournal(){
  if(document.getElementById('screen-xp-journal'))return;
  const screen=engineNode('section','screen');screen.id='screen-xp-journal';
  const header=engineNode('div','page-header');const back=engineButton('←',goBack);back.className='back-button';
  header.append(back,engineNode('div','page-title','Журнал опыта'));
  const content=engineNode('div');content.id='xp-journal-content';screen.append(header,content);document.querySelector('main.container').append(screen);
  const style=engineNode('style');style.textContent='.xp-filters{display:flex;flex-wrap:wrap;gap:6px;margin:12px 0}.xp-filters button{border:1px solid #475569;background:#1e293b;color:#f8fafc;padding:8px;border-radius:8px}.xp-filters button.active{background:#4f46e5}.xp-event{display:flex;align-items:center;gap:10px;padding:12px;background:#1e293b;border-radius:12px;margin:8px 0}.xp-event>div{flex:1;min-width:0;overflow-wrap:anywhere}.xp-amount{color:#4ade80;white-space:nowrap}.xp-date{font-size:12px;color:#94a3b8;margin-top:12px}';document.head.append(style);
}
async function openXPJournal(){setupXPJournal();showScreen('xp-journal');XPJournal.request++;XPJournal.items=[];XPJournal.offset=0;XPJournal.hasMore=true;XPJournal.busy=false;XPJournal.filter='all';renderXPJournal();await loadXPJournal();}
async function loadXPJournal(){
  const j=XPJournal;if(j.busy||!j.hasMore)return;
  const request=j.request;j.busy=true;renderXPJournal();
  try{const page=await api('getXPHistory',{offset:j.offset,limit:30});if(request!==j.request)return;
    const ids=new Set(j.items.map(x=>x.xpId));for(const item of page.items){if(!ids.has(item.xpId)){j.items.push(item);ids.add(item.xpId);}}
    j.offset=page.nextOffset;j.hasMore=page.hasMore;
  }catch(error){if(request===j.request)j.error=error.message;}
  finally{if(request===j.request){j.busy=false;renderXPJournal();}}
}
function renderXPJournal(){
  const j=XPJournal,c=document.getElementById('xp-journal-content');if(!c)return;c.replaceChildren();
  const p=RPG.profile;if(p){const card=engineNode('div','rpg-card');card.append(engineNode('div','rpg-level',p.totalXP+' XP'),engineNode('div','rpg-meta','Уровень '+p.level+' · '+p.currentXP+' / '+p.requiredXP+' XP'));c.append(card);}
  const filters=engineNode('div','xp-filters');for(const [id,name] of [['all','Все'],['training','Тренировки'],['quest','Квесты'],['achievement','Достижения']]){const b=engineButton(name,()=>{j.filter=id;renderXPJournal();});b.className=j.filter===id?'active':'';filters.append(b);}c.append(filters);
  c.append(engineButton('↻ Обновить',async()=>{j.error=null;await openXPJournal();}));
  let lastDate='';let count=0;
  for(const item of j.items){const type=item.type==='quest'||item.type==='achievement'?item.type:item.module;if(j.filter!=='all'&&j.filter!==type)continue;count++;
    const date=new Date(item.earnedAt).toLocaleDateString('ru-RU',{timeZone:LifeOS.user?.timezone||'Europe/Moscow'});if(date!==lastDate){c.append(engineNode('div','xp-date',date));lastDate=date;}
    const row=engineNode('div','xp-event');const desc=engineNode('div');desc.append(engineNode('strong','',item.description),engineNode('div','rpg-meta',type==='quest'?'Квест':type==='achievement'?'Достижение':'Тренировки'));row.append(desc,engineNode('strong','xp-amount','+'+item.xp+' XP'));c.append(row);
  }
  if(!count&&!j.busy)c.append(engineNode('p','rpg-meta',j.hasMore?'Нет записей в загруженной части. Загрузи ещё.':'Нет начислений.'));
  if(j.error)c.append(engineNode('p','rpg-meta',j.error));
  if(j.busy)c.append(engineNode('p','rpg-meta','Загрузка...'));else if(j.hasMore)c.append(engineButton('Показать ещё',()=>{j.error=null;loadXPJournal();}));
}
const engineOriginalOpenModule=openModule;
openModule=function(module){if(module==='Quests'&&LifeOS.initialized){hapticFeedback();return openQuests();}return engineOriginalOpenModule(module);};
const engineOriginalAPI=api;
api=async function(action,data={}){const result=await engineOriginalAPI(action,data);if(action==='finishWorkout'){invalidateEngineHistory();refreshQuestHome();refreshCharacterHome();}return result;};
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&LifeOS.initialized){invalidateEngineHistory();refreshCharacterHome();refreshQuestHome();}});
LifeOS.version='1.5.0';
document.addEventListener('DOMContentLoaded',()=>{let attempts=0;const timer=setInterval(()=>{if(LifeOS.initialized){clearInterval(timer);refreshQuestHome();}else if(++attempts>=120)clearInterval(timer);},500);});
