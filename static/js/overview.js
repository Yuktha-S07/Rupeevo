const formatCurrency=(value)=>new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",maximumFractionDigits:0}).format(value);
const stored=JSON.parse(localStorage.getItem("rupeevo-transactions")||"[]");
const transactions=stored.length?stored:[
    {name:"Salary credit",category:"Income",account:"HDFC Bank",amount:48500,credit:true,date:"2026-11-22"},
    {name:"BigBasket",category:"Food",account:"HDFC Bank",amount:1840,credit:false,date:"2026-11-21"},
    {name:"Amazon India",category:"Shopping",account:"ICICI Bank",amount:2499,credit:false,date:"2026-11-20"}
];
document.getElementById("overview-transactions").innerHTML=transactions.slice(0,4).map(transaction=>`
    <div class="transaction-row-summary"><span class="transaction-symbol">${transaction.name[0]}</span><div><strong>${transaction.name}</strong><span>${transaction.category} · ${transaction.account}</span></div><strong class="${transaction.credit?"credit":""}">${transaction.credit?"+":"-"}${formatCurrency(transaction.amount)}</strong></div>`).join("")||'<p style="color:#929e96;font-size:.72rem">No recent transactions.</p>';
