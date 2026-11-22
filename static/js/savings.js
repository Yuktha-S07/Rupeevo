const goals = [
    { id:1, name:"New Laptop", target:60000, saved:42000, date:"2027-03-31", category:"Laptop", icon:"laptop" },
    { id:2, name:"Emergency Fund", target:30000, saved:18500, date:"2027-01-15", category:"Emergency", icon:"emergency" },
    { id:3, name:"Vacation", target:20000, saved:13750, date:"2027-05-20", category:"Vacation", icon:"vacation" },
    { id:4, name:"Home Deposit", target:10000, saved:10000, date:"2026-11-15", category:"Home", icon:"home" }
];
let currentFilter = "ongoing";

const formatCurrency = value => new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",maximumFractionDigits:0}).format(value);
const grid = document.getElementById("goal-grid");
const modal = document.getElementById("goal-modal");
const contributionModal = document.getElementById("contribution-modal");
const form = document.getElementById("goal-form");
const contributionForm = document.getElementById("contribution-form");

function showToast(message) {
    const toast=document.getElementById("toast");
    toast.textContent=message; toast.classList.add("visible");
    clearTimeout(showToast.timer); showToast.timer=setTimeout(()=>toast.classList.remove("visible"),2600);
}
function illustration(category) {
    const key=category.toLowerCase();
    if(key==="laptop") return '<div class="illustration-laptop"></div>';
    if(key==="emergency") return '<div class="illustration-emergency"></div>';
    if(key==="vacation") return '<div class="illustration-vacation"></div>';
    if(key==="vehicle") return '<div class="illustration-vehicle"></div>';
    if(key==="home") return '<div class="illustration-home"></div>';
    return '<div class="illustration-other"></div>';
}
function dateText(date) {
    return new Intl.DateTimeFormat("en-IN",{day:"numeric",month:"short",year:"numeric"}).format(new Date(`${date}T12:00:00`));
}
function estimate(goal) {
    const today=new Date("2026-11-22T12:00:00");
    const target=new Date(`${goal.date}T12:00:00`);
    const remaining=Math.max(goal.target-goal.saved,0);
    if(!remaining) return "Goal complete";
    const months=Math.max(1,Math.ceil((target-today)/(1000*60*60*24*30)));
    return `${formatCurrency(Math.ceil(remaining/months))}/month needed`;
}
function renderGoals() {
    const visible=goals.filter(goal=>goal.saved>=goal.target ? currentFilter==="completed" : currentFilter==="ongoing");
    grid.innerHTML=visible.map(goal=>{
        const complete=goal.saved>=goal.target;
        const percent=Math.min(100,Math.round(goal.saved/goal.target*100));
        const remaining=Math.max(goal.target-goal.saved,0);
        return `<article class="goal-card ${complete?"completed":""}" data-goal-id="${goal.id}">
            <div class="goal-visual ${goal.category.toLowerCase()}"><div class="goal-illustration">${illustration(goal.category)}</div>${complete?'<span class="goal-complete-badge">Completed</span>':''}</div>
            <div class="goal-body">
                <div class="goal-heading"><div class="goal-title"><h3>${goal.name}</h3><p>Target · ${dateText(goal.date)}</p></div>
                <div class="goal-menu"><button class="icon-button goal-menu-toggle" type="button" aria-label="Actions for ${goal.name}" aria-expanded="false"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/></svg></button><div class="card-menu" hidden><button type="button" data-action="edit">Edit goal</button><button type="button" data-action="delete" class="danger">Delete goal</button></div></div></div>
                <div class="goal-values"><strong>${formatCurrency(goal.saved)}</strong><span>of ${formatCurrency(goal.target)}</span></div>
                <div class="goal-progress ${complete?"complete":""}" aria-label="${percent}% saved"><span style="width:${percent}%"></span></div>
                <div class="goal-meta"><strong class="${complete?"complete":""}">${percent}% saved</strong><span>${complete?"Target reached":`${formatCurrency(remaining)} remaining`}</span></div>
                <div class="goal-footer"><div class="estimate">Estimated pace<strong>${estimate(goal)}</strong></div>${complete?"":'<button type="button" data-action="contribute">Add money</button>'}</div>
            </div>
        </article>`;
    }).join("") || '<p class="empty-state">No goals in this view.</p>';
    const totalSaved=goals.reduce((sum,goal)=>sum+goal.saved,0);
    const totalTarget=goals.reduce((sum,goal)=>sum+goal.target,0);
    document.getElementById("total-saved").textContent=formatCurrency(totalSaved);
    document.getElementById("total-target").textContent=formatCurrency(totalTarget);
    document.getElementById("overall-percent").textContent=`${Math.round(totalSaved/totalTarget*100)}%`;
    document.getElementById("completed-count").textContent=goals.filter(goal=>goal.saved>=goal.target).length;
}
function openGoal(goal=null){
    form.reset(); document.getElementById("goal-id").value=goal?.id||"";
    document.getElementById("goal-modal-eyebrow").textContent=goal?"EDIT SAVINGS GOAL":"NEW SAVINGS GOAL";
    document.getElementById("goal-modal-title").textContent=goal?"Edit savings goal":"Create savings goal";
    document.getElementById("save-goal").textContent=goal?"Save changes":"Create goal";
    if(goal){document.getElementById("goal-name").value=goal.name;document.getElementById("goal-category").value=goal.category;document.getElementById("goal-target").value=goal.target;document.getElementById("goal-saved").value=goal.saved;document.getElementById("goal-date").value=goal.date;}
    modal.hidden=false;document.body.style.overflow="hidden";
}
function closeModal(modalElement){modalElement.hidden=true;document.body.style.overflow="";}
document.getElementById("open-goal").addEventListener("click",()=>openGoal());
form.addEventListener("submit",event=>{
    event.preventDefault();
    const id=Number(document.getElementById("goal-id").value);
    const data={name:document.getElementById("goal-name").value.trim(),category:document.getElementById("goal-category").value,target:Number(document.getElementById("goal-target").value),saved:Number(document.getElementById("goal-saved").value||0),date:document.getElementById("goal-date").value};
    if(id){Object.assign(goals.find(goal=>goal.id===id),data);showToast("Savings goal updated");}
    else{goals.push({id:Date.now(),...data});showToast("Savings goal created");}
    renderGoals();closeModal(modal);
});
function openContribution(goal){
    document.getElementById("contribution-id").value=goal.id;
    document.getElementById("contribution-amount").value="";
    document.getElementById("contribution-goal").innerHTML=`<div class="goal-illustration" style="width:3rem;height:3rem"><div class="illustration-${goal.category.toLowerCase()}" style="transform:scale(.55)"></div></div><div><strong>${goal.name}</strong><span>${formatCurrency(goal.saved)} saved · ${formatCurrency(Math.max(goal.target-goal.saved,0))} remaining</span></div>`;
    contributionModal.hidden=false;document.body.style.overflow="hidden";
}
contributionForm.addEventListener("submit",event=>{
    event.preventDefault();
    const goal=goals.find(item=>item.id===Number(document.getElementById("contribution-id").value));
    const amount=Number(document.getElementById("contribution-amount").value);
    if(goal&&amount>0){goal.saved=Math.min(goal.target,goal.saved+amount);renderGoals();closeModal(contributionModal);showToast(goal.saved>=goal.target?"Savings goal completed":"Contribution added");}
});
grid.addEventListener("click",event=>{
    const card=event.target.closest(".goal-card");if(!card)return;
    const goal=goals.find(item=>item.id===Number(card.dataset.goalId));if(!goal)return;
    const toggle=event.target.closest(".goal-menu-toggle");
    if(toggle){const menu=card.querySelector(".card-menu");const open=menu.hidden;document.querySelectorAll(".card-menu").forEach(item=>item.hidden=true);document.querySelectorAll(".goal-menu-toggle").forEach(item=>item.setAttribute("aria-expanded","false"));menu.hidden=!open;toggle.setAttribute("aria-expanded",String(open));return;}
    const action=event.target.closest("[data-action]");if(!action)return;
    document.querySelectorAll(".card-menu").forEach(item=>item.hidden=true);
    if(action.dataset.action==="edit")openGoal(goal);
    if(action.dataset.action==="contribute")openContribution(goal);
    if(action.dataset.action==="delete"&&confirm(`Delete the ${goal.name} savings goal?`)){goals.splice(goals.findIndex(item=>item.id===goal.id),1);renderGoals();showToast("Savings goal deleted");}
});
document.querySelectorAll(".modal-close").forEach(button=>button.addEventListener("click",()=>closeModal(button.closest(".modal-backdrop"))));
document.querySelectorAll(".modal-backdrop").forEach(backdrop=>backdrop.addEventListener("mousedown",event=>{if(event.target===backdrop)closeModal(backdrop)}));
document.addEventListener("keydown",event=>{if(event.key==="Escape")document.querySelectorAll(".modal-backdrop:not([hidden])").forEach(closeModal)});
document.querySelectorAll(".view-tabs button").forEach(button=>button.addEventListener("click",()=>{document.querySelectorAll(".view-tabs button").forEach(item=>item.classList.remove("active"));button.classList.add("active");currentFilter=button.dataset.filter;renderGoals();}));
renderGoals();
