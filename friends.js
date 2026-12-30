// LifeOS Friends UI v1.2
const FriendsUI={busy:false,tab:'friends',query:''};
const friendsFlags={discoverable:'Отображаться в поиске',allow_friend_requests:'Принимать заявки',show_xp:'Уровень и XP',show_achievements:'Достижения',show_streak:'Тренировочная серия',show_activity:'Календарь активности',show_workout_history:'История тренировок',show_records:'Личные рекорды',show_skills:'Навыки и характеристики',show_rank:'Ранг'};
function frEl(tag,text,cls){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;}
function frButton(text,fn){const b=frEl('button',text,'fr-button');b.type='button';b.onclick=fn;return b;}
function frStatus(text){document.getElementById('fr-status').textContent=text;}
function frBusy(v){FriendsUI.busy=v;document.querySelectorAll('#screen-friends button:not(.back-button),#screen-friends input').forEach(e=>e.disabled=v);}
async function frRun(fn){if(FriendsUI.busy)return;frBusy(true);frStatus('Загрузка…');try{await fn();frStatus('');}catch(e){frStatus(e.message||'Ошибка. Повтори запрос.');}finally{frBusy(false);}}
function openFriends(){if(!LifeOS.initialized)return;showScreen('friends');if(!FriendsUI.busy)frSelect('friends');}
function frSelect(tab){if(FriendsUI.busy)return;FriendsUI.tab=tab;frRun(frLoad);}
async function frLoad(){const root=document.getElementById('fr-list');root.replaceChildren();const tab=FriendsUI.tab;document.querySelectorAll('[data-fr-tab]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.frTab===tab)));document.getElementById('fr-search').hidden=tab!=='search';const own=await api('getSocialProfile');document.getElementById('fr-name').textContent=own.displayName;document.getElementById('fr-id').textContent=own.publicId;document.getElementById('fr-copy').onclick=async()=>{try{await navigator.clipboard.writeText(own.publicId);frStatus('ID скопирован');}catch(e){frStatus('Скопируй ID вручную: '+own.publicId);}};
if(tab==='privacy'){const p=await api('getSocialPrivacy');const inputs={};Object.entries(friendsFlags).forEach(([k,label])=>{const row=frEl('label',undefined,'fr-toggle'),i=frEl('input');i.type='checkbox';i.checked=p[k]===true;inputs[k]=i;row.append(frEl('span',label),i);root.append(row);});root.append(frButton('Сохранить настройки',()=>frRun(async()=>{await api('updateSocialPrivacy',{privacy:Object.fromEntries(Object.entries(inputs).map(([k,i])=>[k,i.checked]))});await frLoad();})));return;}
let items=[];if(tab==='friends')items=await api('getFriends');if(tab==='requests')items=await api('getFriendRequests');if(tab==='blocks')items=await api('getBlockedUsers');if(tab==='search'){if(FriendsUI.query.length<2){root.append(frEl('p','Введи имя или LifeOS ID (от 2 символов).'));return;}items=await api('searchSocialUsers',{query:FriendsUI.query});}if(!Array.isArray(items))throw Error('Некорректный ответ сервера');if(!items.length){root.append(frEl('p',tab==='search'?'Ничего не найдено':'Пока здесь пусто'));return;}if(tab==='requests'){for(const dir of ['incoming','outgoing']){root.append(frEl('h3',dir==='incoming'?'Входящие':'Исходящие'));const rows=items.filter(r=>r.direction===dir);if(!rows.length)root.append(frEl('p','Нет заявок'));rows.forEach(r=>root.append(frCard(r,tab)));}}else items.forEach(r=>root.append(frCard(r,tab)));}
function frCard(r,tab){const p=r.profile||r,card=frEl('div',undefined,'fr-card'),head=frEl('div',undefined,'fr-person'),avatar=frEl('span',(p.displayName||'?').slice(0,1).toUpperCase(),'fr-avatar'),info=frEl('div');info.append(frEl('strong',p.displayName||'LifeOS'),frEl('small',p.publicId));head.append(avatar,info);card.append(head);const actions=frEl('div',undefined,'fr-actions');const add=(label,action,question)=>actions.append(frButton(label,()=>{if(FriendsUI.busy)return;if(question&&!window.confirm(question))return;frRun(async()=>{await api(action,{publicId:p.publicId});await frLoad();});}));if(tab==='friends'){actions.append(frButton('Профиль',()=>openFriendProfile(p.publicId)));add('Удалить','removeFriend','Удалить из друзей?');}if(tab==='requests'){if(r.direction==='incoming'){add('Принять','acceptFriendRequest');add('Отклонить','declineFriendRequest');}else add('Отменить','cancelFriendRequest');}if(tab==='search'){if(r.status==='accepted')card.append(frEl('small','Уже в друзьях'));else if(r.status==='pending')card.append(frEl('small','Заявка ожидает ответа'));else if(r.allowFriendRequests)add('Добавить','sendFriendRequest');else card.append(frEl('small','Заявки отключены'));}if(tab==='blocks')add('Разблокировать','unblockSocialUser','Разблокировать пользователя?');else add('Заблокировать','blockSocialUser','Заблокировать пользователя? Дружба и заявки будут отменены.');card.append(actions);return card;}
function frSearch(event){event.preventDefault();if(FriendsUI.busy)return;FriendsUI.query=document.getElementById('fr-query').value.trim();frSelect('search');}

// Friend profile: fresh authorized snapshot on every request.
const FriendProfileUI={id:null,weeks:12,offset:0,request:0};
function openFriendProfile(id){if(FriendsUI.busy||!LifeOS.initialized)return;FriendProfileUI.id=id;FriendProfileUI.weeks=12;FriendProfileUI.offset=0;showScreen('friend-profile');fpLoad();}
function fpSection(root,title){
  const card=frEl('section',undefined,'fp-card');
  card.append(frEl('h2',title));
  root.append(card);
  return card;
}
function fpLine(root,label,value){const row=frEl('div',undefined,'fp-line');row.append(frEl('span',label),frEl('strong',String(value??'—')));root.append(row);}
function fpChange(weeks,offset){FriendProfileUI.weeks=weeks;FriendProfileUI.offset=offset;fpLoad();}
async function fpLoad(){const state=FriendProfileUI,seq=++state.request,id=state.id,weeks=state.weeks,offset=state.offset,root=document.getElementById('fp-content'),status=document.getElementById('fp-status');root.replaceChildren();status.textContent='Загрузка…';try{const data=await api('getFriendSocialProfile',{publicId:id,weeks,offset,limit:20});if(seq!==state.request||LifeOS.currentScreen!=='friend-profile')return;fpRender(root,data,weeks,offset);status.textContent='';}catch(e){if(seq!==state.request||LifeOS.currentScreen!=='friend-profile')return;root.replaceChildren();status.textContent='Профиль недоступен. '+(e.message||'Повтори запрос.');}}
function fpRender(root,d,weeks,offset){
 const p=d.profile;
 const head=frEl('section',undefined,'fp-card fp-profile');
 const identity=frEl('div',undefined,'fp-identity');
 const name=p.displayName||'LifeOS';
 const avatar=frEl('span',Array.from(name)[0].toLocaleUpperCase('ru'),'fr-avatar');
 avatar.setAttribute('aria-hidden','true');
 const info=frEl('div',undefined,'fp-person');
 info.append(frEl('h2',name),frEl('small',p.publicId));
 identity.append(avatar,info);
 head.append(identity);
 if(p.bio)head.append(frEl('p',p.bio,'fp-bio'));
 root.append(head);
 const section=(title,key,render)=>{
   const card=fpSection(root,title);
   if(d[key]==null)card.append(frEl('p','Скрыто настройками приватности','fp-note'));
   else render(card,d[key]);
 };
 section('Персонаж','xp',(c,x)=>{fpLine(c,'Уровень',x.level);fpLine(c,'Общий XP',x.totalXP);if(Number.isFinite(x.currentXP)&&x.requiredXP>0){const bar=frEl('progress');bar.max=x.requiredXP;bar.value=x.currentXP;bar.setAttribute('aria-label','Прогресс уровня');c.append(bar,frEl('small',x.currentXP+' / '+x.requiredXP+' XP'));}});
 section('Ранг','rank',(c,x)=>fpLine(c,x.id,x.name));
 const compare=fpSection(root,'Сравнение');
 compare.classList.add('fp-comparison');
 compare.append(frButton('Сравнить со мной',()=>fcLoad(compare,30,p.publicId)));
 section('Навыки','skills',(c,x)=>x.forEach(s=>fpLine(c,s.name,'LVL '+s.level+' · '+s.currentXP+' / '+s.requiredXP+' XP')));
 section('Характеристики','attributes',(c,x)=>x.forEach(a=>fpLine(c,a.name,a.value)));
 section('Дисциплина','streak',(c,x)=>{fpLine(c,'Текущая серия, нед.',x.currentStreak);fpLine(c,'Лучшая серия, нед.',x.bestStreak);});
 section('Достижения','achievements',(c,x)=>{if(!x.length)c.append(frEl('p','Пока нет достижений'));x.forEach(a=>c.append(frEl('p','🏆 '+a.name)));});
 section('Календарь активности','activity',(card,activity)=>{
   fpLine(card,'Всего тренировок',activity.totalWorkouts);
   fpLine(card,'Последняя тренировка',activity.lastWorkoutDate);
   const periods=frEl('div',undefined,'fr-actions fp-periods');
   periods.setAttribute('role','group');
   periods.setAttribute('aria-label','Период календаря');
   for(const count of [4,12,26,52]){
     const button=frButton(count+' нед.',()=>fpChange(count,offset));
     button.setAttribute('aria-pressed',String(count===weeks));
     periods.append(button);
   }
   const grid=frEl('div',undefined,'fp-calendar');
   const detail=frEl('p',undefined,'fp-note fp-day-detail');
   detail.setAttribute('aria-live','polite');
   for(const day of ['Пн','Вт','Ср','Чт','Пт','Сб','Вс'])grid.append(frEl('small',day));
   for(const day of activity.days){
     const label=day.date+' · '+day.count+' трен.';
     const cell=frEl('button',String(Number(day.date.slice(-2))),'fp-day');
     cell.type='button';
     if(day.count)cell.classList.add('fp-active');
     if(day.date===activity.today){
       cell.classList.add('fp-today');
       cell.setAttribute('aria-current','date');
     }
     cell.title=label;
     cell.setAttribute('aria-label',label);
     cell.onclick=()=>{detail.textContent=label;};
     grid.append(cell);
   }
   card.append(periods,frEl('small',activity.from+' — '+activity.today,'fp-range'),grid,detail);
 });
 section('История тренировок','history',(c,x)=>{fpLine(c,'Всего тренировок',x.total);if(!x.items.length)c.append(frEl('p','Нет тренировок на этой странице'));x.items.forEach(w=>{const item=frEl('details',undefined,'fp-workout');item.append(frEl('summary',w.date+' · '+w.exercises.length+' упр.'));w.exercises.forEach(e=>{item.append(frEl('h4',e.name));e.sets.forEach(s=>{const parts=[s.type==='working'?'Рабочий':'Разминочный'];if(s.weightKg!=null)parts.push(s.weightKg+' кг'+(e.loadBasis==='per_hand'?' / руку':''));if(s.reps!=null)parts.push(s.reps+' повт.');if(s.durationSec!=null)parts.push(s.durationSec+' сек.');if(s.distanceM!=null)parts.push(s.distanceM+' м');item.append(frEl('p',parts.join(' · ')));});});c.append(item);});const nav=frEl('div',undefined,'fr-actions');if(offset>0)nav.append(frButton('Назад',()=>fpChange(weeks,Math.max(0,offset-20))));if(x.hasMore)nav.append(frButton('Далее',()=>fpChange(weeks,x.nextOffset)));c.append(nav);});
 section('Личные рекорды','records',(c,x)=>{if(!x.length)c.append(frEl('p','Пока нет рекордов'));x.forEach(r=>{const item=frEl('div',undefined,'fp-record');item.append(frEl('strong',r.name));const unit=r.loadBasis==='per_hand'?' кг / руку':' кг';if(r.maxWeightKg!=null)fpLine(item,'Макс. вес',r.maxWeightKg+unit);fpLine(item,'Макс. повторений',r.maxReps);if(r.estimated1RM!=null)fpLine(item,'Расчётный 1ПМ',r.estimated1RM+unit);c.append(item);});});
}

async function fcLoad(root,days,id){
 const seq=FriendProfileUI.request;root.replaceChildren(frEl('h2','Сравнение'),frEl('p','Загрузка…'));
 try{const d=await api('getFriendComparison',{publicId:id,days});if(seq!==FriendProfileUI.request||!root.isConnected||LifeOS.currentScreen!=='friend-profile')return;
 root.replaceChildren(frEl('h2','Ты и '+d.profile.displayName));const tabs=frEl('div',undefined,'fr-actions');[7,30,90,365].forEach(n=>{const b=frButton(n+' дн.',()=>fcLoad(root,n,id));b.setAttribute('aria-pressed',String(n===days));tabs.append(b);});root.append(tabs);if(d.from)root.append(frEl('small','Активность: '+d.from+' — '+d.to+' (твой часовой пояс)'));root.append(frEl('small','Остальные показатели — за всё время.'));
 const labels={level:'Уровень',xp:'XP',achievements:'Достижения',workouts:'Тренировки',currentStreak:'Текущая серия, нед.',bestStreak:'Лучшая серия, нед.'};
 const line=(parent,label,pair,unit='')=>{if(!pair)return;const row=frEl('div',undefined,'fc-row');row.append(frEl('small',label));const values=frEl('div',undefined,'fc-values');values.append(frEl('strong','Ты: '+pair.mine+unit,pair.leader==='mine'?'fc-lead':''),frEl('strong','Друг: '+pair.friend+unit,pair.leader==='friend'?'fc-lead':''));row.append(values);parent.append(row);};
 Object.entries(labels).forEach(([k,label])=>line(root,label,d.metrics[k]));if(!Object.values(d.metrics).some(Boolean))root.append(frEl('p','Нет доступных общих показателей'));
 root.append(frEl('h4','Общие упражнения'));if(d.records===null)root.append(frEl('p','Рекорды скрыты'));else if(!d.records.length)root.append(frEl('p','Нет общих упражнений с рекордами'));else d.records.forEach(r=>{const c=frEl('div',undefined,'fp-record');c.append(frEl('strong',r.name));const unit=r.loadBasis==='per_hand'?' кг / руку':' кг';line(c,'Макс. вес',r.weight,unit);line(c,'Макс. повторений',r.reps);line(c,'Расчётный 1ПМ',r.estimated1RM,unit);root.append(c);});
 }catch(e){if(seq!==FriendProfileUI.request||!root.isConnected)return;root.replaceChildren(frEl('h2','Сравнение'),frEl('p','Сравнение недоступно'),frButton('Повторить',()=>fcLoad(root,days,id)));}
}

// Social home and notification center
let snHomeSeq=0,snSeq=0,snBusy=false;
async function refreshSocialHome(){if(!LifeOS.initialized)return;const seq=++snHomeSeq;const count=document.getElementById('social-home-count'),unread=document.getElementById('social-home-unread');try{const d=await api('getSocialHome');if(seq!==snHomeSeq)return;count.textContent='Друзья: '+d.friends+' · Заявки: '+d.incoming;unread.textContent='Непрочитанные: '+d.unread;}catch(e){if(seq===snHomeSeq){count.textContent='Статистика недоступна';unread.textContent='—';}}}
function openNotifications(){if(!LifeOS.initialized)return;showScreen('notifications');loadNotifications();}
async function loadNotifications(){const seq=++snSeq,root=document.getElementById('sn-list'),status=document.getElementById('sn-status');root.replaceChildren();status.textContent='Загрузка…';try{const d=await api('getSocialNotifications');if(seq!==snSeq||LifeOS.currentScreen!=='notifications')return;status.textContent='Непрочитанные: '+d.unread+' · До 50 актуальных событий';if(!d.items.length)root.append(frEl('p','Нет актуальных уведомлений'));d.items.forEach(n=>{const card=frEl('div',undefined,'fr-card'+(n.isRead?'':' sn-unread'));card.append(frEl('strong',n.actor.displayName),frEl('p',n.type==='friend_request'?'Отправил(а) заявку в друзья':'Принял(а) заявку в друзья'),frEl('small',new Date(n.createdAt).toLocaleString('ru-RU')));const actions=frEl('div',undefined,'fr-actions');if(!n.isRead)actions.append(frButton('Прочитано',()=>snRead('markSocialNotificationRead',{id:n.id})));actions.append(frButton(n.type==='friend_request'?'К заявкам':'К друзьям',()=>{if(FriendsUI.busy)return;showScreen('friends');frSelect(n.type==='friend_request'?'requests':'friends');}));card.append(actions);root.append(card);});}catch(e){if(seq===snSeq)status.textContent=e.message||'Ошибка загрузки';}}
async function snRead(action,data={}){if(snBusy)return;snBusy=true;try{await api(action,data);if(LifeOS.currentScreen==='notifications')await loadNotifications();refreshSocialHome();}catch(e){document.getElementById('sn-status').textContent=e.message||'Ошибка';}finally{snBusy=false;}}
function readAllNotifications(){snRead('markAllSocialNotificationsRead');}
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&LifeOS.initialized){refreshSocialHome();if(LifeOS.currentScreen==='notifications')loadNotifications();}});
