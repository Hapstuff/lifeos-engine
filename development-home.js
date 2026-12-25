// LifeOS Home UI 2.0
let developmentHomeSeq=0;
async function refreshDevelopmentHome(){
 if(!LifeOS.initialized)return;
 const seq=++developmentHomeSeq,r=document.getElementById('development-home-rank'),letter=document.getElementById('home-rank-letter');
 if(!r||!letter)return;
 try{const d=await api('getRankProfile');if(seq!==developmentHomeSeq)return;const rank=d.currentRank;if(!rank||!['E','D','C','B','A','S','SS','SSS'].includes(rank.id))throw Error('Invalid rank');r.textContent=rank.id+'-RANK · '+rank.name;letter.textContent=rank.id;letter.setAttribute('font-size',rank.id.length===3?'19':rank.id.length===2?'24':'29');letter.closest('svg').style.color=/^#[0-9a-f]{6}$/i.test(rank.color)?rank.color:'#94a3b8';}
 catch(e){if(seq===developmentHomeSeq){r.textContent='Ранг недоступен';letter.textContent='—';}}
}
function setupHomeIndicators(){const status=document.getElementById('app-status'),unread=document.getElementById('social-home-unread'),badge=document.getElementById('home-unread-badge');if(!status||!unread||!badge)return;const update=()=>{status.classList.toggle('home-online',status.textContent.trim()==='LifeOS Online');const match=unread.textContent.match(/Непрочитанные:\s*(\d+)/);const n=match?Number(match[1]):0;badge.hidden=!n;badge.textContent=n>99?'99+':String(n);};new MutationObserver(update).observe(status,{childList:true,characterData:true,subtree:true});new MutationObserver(update).observe(unread,{childList:true,characterData:true,subtree:true});update();}
document.addEventListener('DOMContentLoaded',setupHomeIndicators);
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&LifeOS.currentScreen==='home')refreshDevelopmentHome();});
