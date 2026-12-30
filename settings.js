// LifeOS Account Settings v1.2
const AccountExport = {busy:false, request:0};
function openAccountSettings() {
  if (!LifeOS.initialized) return alert('Дождись подключения к серверу');
  document.getElementById('account-settings-version').textContent=LifeOS.version;
  showScreen('account-settings');
  if (backend) renderRestSettings();
}

function renderRestSettings() {
  const form = document.getElementById('rest-settings-form');
  const status = document.getElementById('rest-settings-status');
  const { enabled, seconds } = form.elements;
  form.hidden = false;
  enabled.checked = LifeOS.restSettings.restTimerEnabled;
  seconds.value = LifeOS.restSettings.defaultRestSec;
  status.textContent = '';
  form.onsubmit = async event => {
    event.preventDefault();
    const data = { restTimerEnabled: enabled.checked, defaultRestSec: seconds.valueAsNumber };
    const controls = Array.from(form.elements);
    controls.forEach(control => { control.disabled = true; });
    try {
      LifeOS.restSettings = await api('updateRestSettings', data);
      status.textContent = 'Настройки сохранены';
      if (LifeOS.restSettings.restTimerEnabled) await restoreRestTimer();
      else hideRestTimer();
    } catch (error) {
      status.textContent = error.message;
    } finally {
      controls.forEach(control => { control.disabled = false; });
    }
  };
}
function openAccountExport() { showScreen('account-export'); }
function setupAccountExport() {
  const form=document.getElementById('account-export-form');
  const period=document.getElementById('account-export-period');
  const dates=document.getElementById('account-export-dates');
  const from=document.getElementById('account-export-from');
  const to=document.getElementById('account-export-to');
  const list=document.getElementById('account-export-sheets');
  const status=document.getElementById('account-export-status');
  const preview=document.getElementById('account-export-preview');
  const keys={profile:'Профиль',summary:'Общая статистика',workouts:'История тренировок',sets:'Все подходы',programs:'Тренировочные программы',records:'Личные рекорды',progress:'Прогресс упражнений',attendance:'Посещаемость',xp:'Журнал XP',achievements:'Достижения',body:'Замеры тела'};
  Object.entries(keys).forEach(([key,name])=>{
    const label=document.createElement('label');label.className='account-check';
    const input=document.createElement('input');input.type='checkbox';input.name='sheet';input.value=key;input.checked=true;
    label.append(input,document.createTextNode(name));list.append(label);
  });

  const download=document.getElementById('account-export-download');
  const save=document.getElementById('account-export-save');
  const invalidate=()=>{save.hidden=true;AccountExport.request++;status.textContent='';preview.replaceChildren();};
  period.addEventListener('change',()=>{dates.hidden=period.value!=='custom';from.required=to.required=!dates.hidden;invalidate();});
  form.addEventListener('change',invalidate);
  document.getElementById('account-export-all').onclick=()=>{const inputs=[...list.querySelectorAll('input')];const next=!inputs.every(i=>i.checked);inputs.forEach(i=>i.checked=next);invalidate();};
  download.textContent=backend?'Скачать Excel':'Получить Excel в Telegram';
  save.textContent='Открыть чат с ботом';
  save.onclick=()=>{
    const tg=window.Telegram?.WebApp;
    if(tg && typeof tg.openTelegramLink==='function') tg.openTelegramLink('https://t.me/LifeOS_Engine_bot');
    else window.open('https://t.me/LifeOS_Engine_bot','_blank','noopener');
  };
  download.onclick=()=>{if(form.reportValidity())run(true);};
  form.addEventListener('submit',e=>{e.preventDefault();run(false);});
  async function run(exportFile){
    if(AccountExport.busy)return;
    const sheets=[...list.querySelectorAll('input:checked')].map(i=>i.value);
    if(!sheets.length){status.textContent='Выбери хотя бы один лист';return;}
    const data={period:period.value,sheets};
    if(period.value==='custom'){if(!from.value||!to.value||from.value>to.value){status.textContent='Проверь даты';return;}data.from=from.value;data.to=to.value;}
    const request=++AccountExport.request;AccountExport.busy=true;
    const controls=[...form.querySelectorAll('input,select,button')];controls.forEach(c=>c.disabled=true);
    save.hidden=true;
    status.textContent=exportFile?'Формируем Excel…':'Получаем данные…';preview.replaceChildren();
    try {
      const telegramApp=window.Telegram?.WebApp;
      if(exportFile && backend && window.location.protocol === 'https:' &&
          typeof telegramApp?.downloadFile === 'function' && telegramApp.isVersionAtLeast?.('8.0')){
        const { path }=await api('getAccountXlsxTicket',data);
        if(request!==AccountExport.request)return;
        if(!/^\/functions\/v1\/lifeos-core\/export\/file\/[A-Za-z0-9_-]{50,1000}\/lifeos-export\.xlsx$/.test(path)){
          throw new Error('Сервер вернул некорректную ссылку на Excel.');
        }
        telegramApp.downloadFile({url:new URL(path,window.location.origin).href,file_name:'lifeos-export.xlsx'},accepted=>{
          if(request===AccountExport.request)status.textContent=accepted?'Telegram начал скачивание.':'Скачивание отменено.';
        });
        if(status.textContent==='Формируем Excel…')status.textContent='Подтверди скачивание в Telegram.';
        return;
      }
      const result=await api(exportFile?(backend?'downloadAccountXlsx':'sendAccountXlsx'):'getExportPreview',data);
      if(request!==AccountExport.request)return;
      if(exportFile && backend){
        const url=URL.createObjectURL(result);
        const link=document.createElement('a');
        link.href=url;
        link.download='lifeos-export.xlsx';
        document.body.append(link);
        try { link.click(); }
        finally { link.remove(); setTimeout(()=>URL.revokeObjectURL(url),1000); }
        status.textContent='Файл Excel готов.';
        return;
      }
      if(exportFile){
        if(result.sent!==true)throw new Error('Отправка не подтверждена. Проверь чат с ботом.');
        save.hidden=false;status.textContent='Excel отправлен в личный чат с ботом. Сохрани файл из Telegram.';return;
      }
      status.textContent=`Период: ${result.period.from||'За всё время'} — ${result.period.to} · ${result.timezone}`;
      result.sheets.forEach(s=>{const row=document.createElement('div');row.className='account-preview-row';const name=document.createElement('span');name.textContent=s.name;const count=document.createElement('strong');count.textContent=String(s.rows);row.append(name,count);preview.append(row);});
    } catch(error){if(request===AccountExport.request)status.textContent=error.message||'Ошибка загрузки';}
    finally{AccountExport.busy=false;controls.forEach(c=>c.disabled=false);}
  }
}
document.addEventListener('DOMContentLoaded',setupAccountExport);

let privacySeq=0, blockedSeq=0;
function openPrivacySettings(){showScreen('privacy-settings');loadPrivacySettings();}
async function loadPrivacySettings(){const seq=++privacySeq,root=document.getElementById('privacy-content'),status=document.getElementById('privacy-status');root.replaceChildren();status.textContent='Загрузка настроек…';try{const p=await api('getSocialPrivacy');if(seq!==privacySeq||LifeOS.currentScreen!=='privacy-settings')return;const inputs={};for(const [k,label] of Object.entries(friendsFlags)){if(typeof p[k]!=='boolean')throw Error('Некорректный параметр: '+k);const row=frEl('label',undefined,'fr-toggle'),i=frEl('input');i.type='checkbox';i.checked=p[k];inputs[k]=i;row.append(frEl('span',label),i);root.append(row);}const save=frButton('Сохранить',async()=>{save.disabled=true;Object.values(inputs).forEach(i=>i.disabled=true);try{await api('updateSocialPrivacy',{privacy:Object.fromEntries(Object.entries(inputs).map(([k,i])=>[k,i.checked]))});if(seq===privacySeq)status.textContent='Настройки сохранены';}catch(e){if(seq===privacySeq)status.textContent=e.message;}finally{save.disabled=false;Object.values(inputs).forEach(i=>i.disabled=false);}});root.append(save);status.textContent='';}catch(e){if(seq===privacySeq)status.textContent='Не удалось загрузить настройки: '+e.message;}}
function openBlockedSettings(){showScreen('blocked-settings');loadBlockedSettings();}
async function loadBlockedSettings(){const seq=++blockedSeq,root=document.getElementById('blocked-content'),status=document.getElementById('blocked-status');root.replaceChildren();status.textContent='Загрузка…';try{const rows=await api('getBlockedUsers');if(seq!==blockedSeq||LifeOS.currentScreen!=='blocked-settings')return;if(!Array.isArray(rows))throw Error('Некорректный ответ');for(const p of rows){const card=frEl('div',undefined,'fr-card');card.append(frEl('p',p.displayName),frButton('Разблокировать',async()=>{if(!confirm('Разблокировать пользователя?'))return;try{await api('unblockSocialUser',{publicId:p.publicId});if(seq===blockedSeq&&LifeOS.currentScreen==='blocked-settings')loadBlockedSettings();}catch(e){status.textContent=e.message;}}));root.append(card);}status.textContent=rows.length?'':'Нет заблокированных пользователей';}catch(e){if(seq===blockedSeq)status.textContent=e.message;}}
