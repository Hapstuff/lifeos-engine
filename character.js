// LifeOS Character UI 2.0; loaded after engine.js and skills.js.
const CharacterUI={request:0};
function chNode(tag,cls,text){return skillsEl(tag,cls,text);}
function chButton(text,fn){const b=chNode('button','rpg-refresh',text);b.type='button';b.onclick=fn;return b;}
function chCard(root,title){const c=chNode('section','ch-card');c.append(chNode('h3','',title));root.append(c);return c;}
function chColor(c){return /^#[0-9a-f]{6}$/i.test(c)?c:'#94a3b8';}
function chBar(root,value,max,color){const t=chNode('div','sk-track'),f=chNode('div','sk-fill');f.style.width=`${Math.max(0,Math.min(100,max>0?100*value/max:0))}%`;f.style.background=chColor(color);t.append(f);root.append(t);}
function chValidate(p, d) {
  skillsValidate(d.skills);
  const keys = ['STR', 'END', 'DIS', 'INT', 'MAS'];
  if (!Array.isArray(d.attributes) ||
      d.attributes.some(a => !a || ![...keys, 'CAP'].includes(a.key) ||
        !Number.isSafeInteger(a.value) || a.value < 1)) {
    throw Error('Некорректные характеристики');
  }
  const attributes = d.attributes.filter(a => a.key !== 'CAP');
  const unique = new Set(d.attributes.map(a => a.key));
  if (attributes.length !== keys.length || unique.size !== d.attributes.length) {
    throw Error('Некорректные характеристики');
  }
  if (!d.rank?.currentRank || !Number.isFinite(d.rank.progressPercent) ||
      d.rank.totalXP !== p.totalXP || d.rank.level !== p.level) {
    throw Error('Профиль изменился. Обнови данные.');
  }
  if (!Number.isSafeInteger(p.currentXP) || !Number.isSafeInteger(p.requiredXP) ||
      p.currentXP < 0 || p.requiredXP <= p.currentXP) {
    throw Error('Некорректный XP');
  }
  return attributes;
}
function chRadar(attrs){const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');svg.setAttribute('viewBox','0 0 320 260');svg.setAttribute('role','img');svg.setAttribute('aria-label','Диаграмма характеристик');const max=Math.max(10,...attrs.map(a=>a.value));const pt=(i,r)=>[160+r*Math.sin(i*2*Math.PI/attrs.length),130-r*Math.cos(i*2*Math.PI/attrs.length)];function add(tag,props,text){const n=document.createElementNS(ns,tag);Object.entries(props).forEach(([k,v])=>n.setAttribute(k,String(v)));if(text!==undefined)n.textContent=text;svg.append(n);}for(const r of [22.5,45,67.5,90])add('polygon',{points:attrs.map((a,i)=>pt(i,r).join(',')).join(' '),fill:'none',stroke:'#475569'});attrs.forEach((a,i)=>{const [x,y]=pt(i,90),[lx,ly]=pt(i,116);add('line',{x1:160,y1:130,x2:x,y2:y,stroke:'#475569'});add('text',{x:lx,y:ly+4,fill:chColor(a.color),'font-size':12,'text-anchor':'middle'},a.key);});add('polygon',{points:attrs.map((a,i)=>pt(i,90*a.value/max).join(',')).join(' '),fill:'#818cf8','fill-opacity':.3,stroke:'#818cf8','stroke-width':2});return svg;}
function chRender(root,p,d){const attributes=chValidate(p,d);root.replaceChildren();const r=d.rank,c=chCard(root,'Персонаж');const badge=chNode('div','ch-rank',r.currentRank.id);badge.style.color=chColor(r.currentRank.color);badge.style.borderColor=chColor(r.currentRank.color);c.append(badge,chNode('h2','ch-center',p.displayName||'Персонаж'),chNode('p','ch-center',`${r.currentRank.id}-RANK · ${r.currentRank.name}`),chNode('h2','ch-center',`LEVEL ${p.level}`),chNode('p','',`Общий опыт: ${p.totalXP} XP`));chBar(c,p.currentXP,p.requiredXP,'#818cf8');c.append(chNode('small','',`${p.currentXP} / ${p.requiredXP} XP`));chBar(c,r.progressPercent,100,r.currentRank.color);c.append(chNode('small','',r.nextRank?`До ранга ${r.nextRank.id}: ${r.xpRemaining} XP · ${r.levelsRemaining} ур.`:'Максимальный ранг достигнут'));const a=chCard(root,'Характеристики');a.append(chRadar(attributes));const grid=chNode('div','ch-grid');attributes.forEach(v=>{const cell=chNode('div','ch-cell');const k=chNode('strong','',v.key);k.style.color=chColor(v.color);cell.append(k,chNode('b','',v.value),chNode('small','',v.name));grid.append(cell);});a.append(grid);const s=chCard(root,'Навыки');visibleSkills(d.skills).filter(v=>v.is_active).forEach(v=>s.append(skillsCard(v)));s.append(chButton('Все навыки',openSkills));for(const [title,items] of [['Достижения тренировок',p.achievements],['Достижения дисциплины',p.streakAchievements]]){const ac=chCard(root,title);for(const v of items||[]){const line=chNode('div','ch-ach',`${v.unlocked?'✓':'🔒'} ${v.icon||''} ${v.name} · +${v.xp} XP`);if(!v.unlocked)line.classList.add('ch-muted');ac.append(line);}}const q=chCard(root,'Квесты и опыт');q.append(chNode('p','',`Опыт за квесты: ${p.questXP} XP · Выполнено: ${p.completedQuests}`),chButton('Квесты',()=>openModule('Quests')),chButton('Журнал опыта',openXPJournal),chButton('Analytics',()=>openModule('Analytics')),chButton('Обновить',refreshCharacterV2));}
async function refreshCharacterV2(){if(LifeOS.currentScreen!=='character')return;const root=document.getElementById('rpg-content'),req=++CharacterUI.request;root.textContent='Загрузка персонажа…';const current=()=>req===CharacterUI.request&&LifeOS.currentScreen==='character';try{const d=await api('getDevelopmentProfile',{});if(!current())return;const p=await api('getCharacterProfile',{});if(!current())return;chRender(root,p,d);showJourneyTitle(root);RPG.profile=p;updateRPGHome();}catch(e){if(current()){root.textContent='Не удалось загрузить персонажа: '+String(e?.message||e).slice(0,200);root.append(chButton('Повторить',refreshCharacterV2));}}}
// Keep engine home updates from replacing the new screen with the legacy renderer.
renderRPGProfile=function(){if(LifeOS.currentScreen==='character')refreshCharacterV2();};
openCharacter=function(){if(!LifeOS.initialized)return;setupRPGScreen();showScreen('character');};
