function showToast(message) {
    const toast=document.getElementById("toast");
    toast.textContent=message;
    toast.classList.add("visible");
    clearTimeout(showToast.timer);
    showToast.timer=setTimeout(()=>toast.classList.remove("visible"),2600);
}

function renderTrendChart() {
    const current=[38,42,40,46,42,39];
    const previous=[44,45,43,41,44,42];
    const labels=["Jun","Jul","Aug","Sep","Oct","Nov"];
    const width=700,height=170,pad=22,max=55;
    const points=value=>value.map((item,index)=>{
        const x=pad+index*((width-pad*2)/(value.length-1));
        const y=height-pad-(item/max)*(height-pad*2);
        return [x,y];
    });
    const currentPoints=points(current).map(p=>p.join(",")).join(" ");
    const previousPoints=points(previous).map(p=>p.join(",")).join(" ");
    document.getElementById("trend-chart").innerHTML=`
        <svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" role="img" aria-label="Current and previous month spending trend">
            <polyline class="previous" points="${previousPoints}"/>
            <polyline class="current" points="${currentPoints}"/>
            ${points(current).map(p=>`<circle cx="${p[0]}" cy="${p[1]}" r="4"/>`).join("")}
            ${points(current).map((p,index)=>`<text x="${p[0]}" y="${height-3}" text-anchor="middle">${labels[index]}</text>`).join("")}
        </svg>`;
}

document.getElementById("refresh-insights").addEventListener("click",()=>{
    showToast("Insights refreshed with recent activity");
});

document.querySelectorAll("[data-insight]").forEach(button=>{
    button.addEventListener("click",()=>{
        const routes={
            food:"/reports",
            shopping:"/budgets",
            savings:"/savings",
            recurring:"/recurring"
        };
        window.location.href=routes[button.dataset.insight];
    });
});

renderTrendChart();
