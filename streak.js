// LifeOS Discipline UI v1.3
let streakRequest = 0;
function streakWeeksLabel(n) {
  return n + ' ' + (n%100>=11 && n%100<=14 ? 'недель' : n%10===1 ? 'неделя' : [2,3,4].includes(n%10) ? 'недели' : 'недель');
}
function streakDateLabel(key) { return new Date(key+'T00:00:00Z').toLocaleDateString('ru-RU',{day:'numeric',month:'short',timeZone:'UTC'}); }
async function openDiscipline() {
  if (!LifeOS.initialized) return;
  showScreen('discipline');
  await refreshDiscipline();
}
async function refreshDiscipline() {
  const request=++streakRequest;
  const content=document.getElementById('streak-content');
  const message=document.getElementById('streak-message');
  content.hidden=true; message.textContent='Загрузка дисциплины...';
  try {
    const [status,calendar]=await Promise.all([api('getStreakStatus'),api('getStreakCalendar',{weeks:1})]);
    if(request!==streakRequest || LifeOS.currentScreen!=='discipline') return;
    if(status.weekStart!==calendar.weekStart) throw new Error('Неделя обновилась. Повтори запрос.');
    const week=calendar.weeks[0];
    const target=status.weeklyTarget, actual=status.completedWorkouts;
    setText('streak-current',streakWeeksLabel(status.currentStreak));
    setText('streak-best',streakWeeksLabel(status.bestStreak));
    document.getElementById('streak-flame').classList.toggle('inactive',status.currentStreak===0);
    setText('streak-period',streakDateLabel(status.weekStart)+' — '+streakDateLabel(status.weekEnd));
    setText('streak-count',target===null?'—':actual+' / '+target);
    document.getElementById('streak-fill').style.width=(target?Math.min(100,actual/target*100):0)+'%';
    document.getElementById('streak-fill').classList.toggle('met',status.goalMet);
    setText('streak-caption',target===null?'Недельная цель ещё не действует':status.goalMet?'✓ Цель выполнена':'Осталось тренировок: '+Math.max(0,target-actual));
    setText('streak-pending',status.pendingGoal?'Следующая цель: '+status.pendingGoal.weeklyTarget+' · с '+streakDateLabel(status.pendingGoal.effectiveFrom):'');
    const grid=document.getElementById('streak-days'); grid.replaceChildren();
    week.days.forEach((day,i)=>{
      const cell=document.createElement('div'); const label=document.createElement('span'); label.textContent=['Пн','Вт','Ср','Чт','Пт','Сб','Вс'][i];
      const tile=document.createElement('div'); tile.className='streak-day';
      if(day.completedWorkouts) tile.classList.add('done'); if(day.isFuture) tile.classList.add('future'); if(day.date===calendar.today) tile.classList.add('today');
      tile.textContent=day.completedWorkouts?'✓':String(Number(day.date.slice(-2))); tile.setAttribute('aria-label',day.date+': '+day.completedWorkouts+' тренировок'); cell.append(label,tile);grid.append(cell);
    });
    content.hidden=false; message.textContent='';
    // Profile synchronization awards only finalized weeks.
    try {
      const profile=await api('getCharacterProfile');
      if(request!==streakRequest || LifeOS.currentScreen!=='discipline')return;
      if(!Array.isArray(profile.streakAchievements))throw new Error('Награды недоступны');
      const next=profile.streakAchievements.find(a=>!a.unlocked);
      setText('streak-reward',next?next.name+' · +'+next.xp+' XP':'Все награды получены');
      setText('streak-reward-progress',next?Math.min(status.closedStreak,next.count)+' / '+next.count+' закрытых недель':'Легенда дисциплины');
    } catch(e) {if(request===streakRequest)setText('streak-reward','Награды недоступны');}
  } catch(e) {if(request===streakRequest)message.textContent=e.message;}
}


// Activity Calendar v1.0
let streakCalendarRequest = 0;
async function openStreakCalendar() {
  if (!LifeOS.initialized) return;
  showScreen('streak-calendar');
  await refreshStreakCalendar();
}
async function refreshStreakCalendar() {
  const request = ++streakCalendarRequest;
  const weeks = Number(document.getElementById('streak-calendar-range').value);
  const list = document.getElementById('streak-calendar-list');
  const message = document.getElementById('streak-calendar-message');
  list.replaceChildren(); message.textContent = 'Загрузка календаря...';
  try {
    const result = await api('getStreakCalendar', {weeks});
    if (request !== streakCalendarRequest || LifeOS.currentScreen !== 'streak-calendar') return;
    if (!Array.isArray(result.weeks)) throw new Error('Календарь недоступен');
    const labels = {success:'Цель выполнена',missed:'Цель не выполнена',no_goal:'Без цели',current:'Текущая неделя',pending:'Ожидает закрытия'};
    const make = (tag, cls, text) => { const el=document.createElement(tag); el.className=cls; if(text!==undefined)el.textContent=text; return el; };
    const fragment = document.createDocumentFragment();
    const totals = result.weeks.reduce((a,w)=>{a.workouts+=w.completedWorkouts; if(w.status==='success')a.success++; if(w.status==='missed')a.missed++; return a;},{workouts:0,success:0,missed:0});
    message.textContent = `Тренировок: ${totals.workouts} · Успешных недель: ${totals.success} · Пропущено: ${totals.missed}`;
    [...result.weeks].reverse().forEach(w=>{
      const card=make('article','sc-week');
      const heading=make('div','sc-heading');
      heading.append(make('strong','',streakDateLabel(w.weekStart)+' — '+streakDateLabel(w.weekEnd)+' '+w.weekEnd.slice(0,4)),make('span','sc-status '+(Object.hasOwn(labels,w.status)?w.status:''),labels[w.status]||'Нет статуса'));
      card.append(heading,make('p','sc-note',w.weeklyTarget===null?`Тренировок: ${w.completedWorkouts}`:`Тренировок: ${w.completedWorkouts} / ${w.weeklyTarget}`));
      const grid=make('div','sc-grid');
      w.days.forEach((d,i)=>{
        const cell=make('div','sc-cell');
        const tile=make('div','sc-tile',String(Number(d.date.slice(-2))));
        if(d.completedWorkouts){tile.classList.add('done');tile.append(make('small','', '×'+d.completedWorkouts));}
        if(d.isFuture)tile.classList.add('future');
        if(d.date===result.today)tile.classList.add('today');
        tile.setAttribute('aria-label',d.date+': '+d.completedWorkouts+' тренировок'+(d.isFuture?' (будущий день)':''));
        cell.append(make('span','',['Пн','Вт','Ср','Чт','Пт','Сб','Вс'][i]),tile);grid.append(cell);
      });
      card.append(grid);fragment.append(card);
    });
    list.append(fragment);
  } catch(e) {if(request===streakCalendarRequest && LifeOS.currentScreen==='streak-calendar')message.textContent=e.message;}
}

// Weekly Goal Settings v1.0
const streakGoalUI={request:0,busy:false,status:null,selected:null};
function sgRender(){
 const s=streakGoalUI, grid=document.getElementById('sg-options');grid.replaceChildren();
 for(let n=1;n<=7;n++){const b=document.createElement('button');b.type='button';b.textContent=n;b.disabled=s.busy;b.setAttribute('aria-pressed',String(s.selected===n));b.onclick=()=>{s.selected=n;sgRender();};grid.append(b);}
 document.getElementById('sg-save').disabled=s.busy||s.selected===null;
}
async function openStreakGoal(){if(!LifeOS.initialized||streakGoalUI.busy)return;showScreen('streak-goal');await refreshStreakGoal();}
async function refreshStreakGoal(){
 const s=streakGoalUI;if(s.busy)return;const req=++s.request,form=document.getElementById('sg-form');form.hidden=true;s.status=null;s.selected=null;setText('sg-message','Загрузка цели...');
 try{const status=await api('getStreakStatus');if(req!==s.request||LifeOS.currentScreen!=='streak-goal')return;
 s.status=status;s.selected=status.pendingGoal?.weeklyTarget??status.weeklyTarget??null;
 setText('sg-current',status.weeklyTarget===null?'Действующая цель не установлена':'Действующая цель: '+status.weeklyTarget);
 setText('sg-pending',status.pendingGoal?'Запланировано: '+status.pendingGoal.weeklyTarget+' с '+streakDateLabel(status.pendingGoal.effectiveFrom):'Запланированной цели нет');
 setText('sg-effective',status.weeklyTarget===null&&!status.pendingGoal?'Первая цель действует с понедельника: сегодня, если сегодня понедельник, иначе со следующего.':'Изменение вступает в силу со следующего понедельника.');
 sgRender();form.hidden=false;setText('sg-message','');
 }catch(e){if(req===s.request)setText('sg-message',e.message);}
}
async function saveStreakGoal(e){e.preventDefault();const s=streakGoalUI;if(s.busy||!s.status||!Number.isInteger(s.selected)||s.selected<1||s.selected>7)return;
 const target=s.selected;if(!confirm('Сохранить цель: '+target+' тренировок в неделю?'))return;
 s.busy=true;sgRender();setText('sg-message','Сохранение...');let result;
 try{result=await api('setStreakGoal',{weeklyTarget:target});}catch(e){setText('sg-message',e.message);return;}finally{s.busy=false;sgRender();}
 if(LifeOS.currentScreen==='streak-goal'){await refreshStreakGoal();setText('sg-message','Цель сохранена: '+result.weeklyTarget+' · с '+streakDateLabel(result.effectiveFrom));}
}
document.addEventListener('DOMContentLoaded',()=>document.getElementById('sg-form').addEventListener('submit',saveStreakGoal));

// Home integration v1.0
let streakHomeRequest = 0;
function streakHomeModel(s) {
  const target=s.weeklyTarget, actual=s.completedWorkouts;
  if (!Number.isInteger(s.currentStreak)||s.currentStreak<0||!Number.isInteger(actual)||actual<0||!(target===null||(Number.isInteger(target)&&target>=1&&target<=7))) throw new Error('Некорректный статус');
  return {series:streakWeeksLabel(s.currentStreak),active:s.currentStreak>0,met:target!==null&&actual>=target,percent:target?Math.min(100,actual/target*100):0,caption:target!==null?`${actual} / ${target} тренировок${actual>=target?' · цель выполнена':''}`:s.pendingGoal?`Цель: ${s.pendingGoal.weeklyTarget} · с ${streakDateLabel(s.pendingGoal.effectiveFrom)}`:'Установи недельную цель'};
}
async function refreshStreakHome(){
  if(!LifeOS.initialized||!document.getElementById('sh-series'))return;
  const request=++streakHomeRequest;
  const fill=document.getElementById('sh-fill'),flame=document.getElementById('sh-flame');
  setText('sh-series','Загрузка...');setText('sh-caption','');fill.style.width='0%';fill.classList.remove('met');flame.classList.add('inactive');
  try{
    const model=streakHomeModel(await api('getStreakStatus'));
    if(request!==streakHomeRequest)return;
    setText('sh-series',model.series);setText('sh-caption',model.caption);
    flame.classList.toggle('inactive',!model.active);fill.style.width=model.percent+'%';fill.classList.toggle('met',model.met);
  }catch(e){if(request===streakHomeRequest){setText('sh-series','Статус недоступен');setText('sh-caption','Открой дисциплину для повторной загрузки');}}
}
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&LifeOS.currentScreen==='home')refreshStreakHome();});
