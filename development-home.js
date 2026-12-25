// LifeOS development home v1.0
let developmentHomeSeq=0;
async function refreshDevelopmentHome(){
 if(!LifeOS.initialized)return;
 const seq=++developmentHomeSeq,r=document.getElementById('development-home-rank'),a=document.getElementById('development-home-attrs'),s=document.getElementById('development-home-skills');
 if(!r||!a||!s)return;
 try{const d=await api('getDevelopmentProfile');if(seq!==developmentHomeSeq)return;
 const rank=d.rank.currentRank,skills=d.skills.filter(x=>x.is_active===true);
 r.textContent=rank.id+'-RANK · '+rank.name;r.style.color=/^#[0-9a-f]{6}$/i.test(rank.color)?rank.color:'';
 a.replaceChildren();d.attributes.forEach(x=>{const el=document.createElement('span');el.textContent=x.key+' '+x.value;a.append(el);});
 s.textContent=skills.length+' активных · '+skills.reduce((sum,x)=>sum+x.totalXP,0)+' Skill XP';
 }catch(e){if(seq!==developmentHomeSeq)return;r.textContent='Ранг недоступен';r.style.color='';a.replaceChildren();s.textContent='Навыки недоступны';}
}
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&LifeOS.currentScreen==='home')refreshDevelopmentHome();});
