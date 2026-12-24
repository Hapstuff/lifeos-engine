// LifeOS Discipline UI v1.0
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
