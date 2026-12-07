// src/components/student/StudentCalendar.tsx
// Student-facing calendar — shows batch / lab batch / institute-wide events + assignment deadlines.
// No DB access here: StudentPortalPage loads everything via the get_student_feed RPC and passes `events`.

import React, { useState, useMemo } from "react";

export type CalEvent = {
  id: string;
  title: string;
  description?: string;
  event_type: string;
  start_time: string;
  end_time?: string;
  all_day: boolean;
  meeting_link?: string;
  color: string;
  is_assignment?: boolean;
};

const DAYS = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
function sameDay(a: Date, b: Date) { return a.getFullYear()===b.getFullYear()&&a.getMonth()===b.getMonth()&&a.getDate()===b.getDate(); }
function fmtTime(d: string) { return new Date(d).toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit",hour12:true}); }

const TYPE_ICONS: Record<string,string> = {
  event:"📅", meeting:"📹", deadline:"⏰", holiday:"🎉", exam:"📝", class:"🏫"
};

export default function StudentCalendar({ events }: { events: CalEvent[] }) {
  const today = new Date();
  const [currentDate, setCurrentDate] = useState(new Date());
  const [selectedEvent, setSelectedEvent] = useState<CalEvent|null>(null);

  const monthGrid = useMemo(() => {
    const y=currentDate.getFullYear(), m=currentDate.getMonth();
    const first=new Date(y,m,1).getDay();
    const days=new Date(y,m+1,0).getDate();
    const prevDays=new Date(y,m,0).getDate();
    const cells:{date:Date;curr:boolean}[]=[];
    for(let i=first-1;i>=0;i--) cells.push({date:new Date(y,m-1,prevDays-i),curr:false});
    for(let i=1;i<=days;i++) cells.push({date:new Date(y,m,i),curr:true});
    const rem=42-cells.length;
    for(let i=1;i<=rem;i++) cells.push({date:new Date(y,m+1,i),curr:false});
    return cells;
  },[currentDate]);

  function getEventsForDay(d:Date) { return events.filter(e=>sameDay(new Date(e.start_time),d)); }

  const upcoming = events.filter(e => new Date(e.start_time) >= new Date(today.getFullYear(),today.getMonth(),today.getDate())).slice(0,10);

  return (
    <div style={{ fontFamily:"'Plus Jakarta Sans',system-ui,sans-serif", maxWidth: 800, margin: "0 auto" }}>
      <style>{`
        .sc-cell { min-height:70px; padding:4px; border:1px solid #F1F5F9; border-radius:6px; cursor:pointer; transition:background .1s; }
        .sc-cell:hover { background:#F8FAFC; }
        .sc-cell.today { background:#EEF2FF; border-color:#C7D2FE; }
        .sc-cell.other { opacity:.25; }
        .sc-dot { font-size:0.625rem; font-weight:600; padding:1px 5px; border-radius:3px; margin-bottom:1px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
      `}</style>

      {/* Event detail modal */}
      {selectedEvent && (
        <div style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.4)",zIndex:100,display:"flex",alignItems:"center",justifyContent:"center",padding:16}} onClick={()=>setSelectedEvent(null)}>
          <div style={{background:"#fff",borderRadius:20,padding:24,maxWidth:400,width:"100%",boxShadow:"0 20px 60px rgba(0,0,0,0.2)"}} onClick={e=>e.stopPropagation()}>
            <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:14}}>
              <div style={{width:10,height:10,borderRadius:3,background:selectedEvent.color}}/>
              <h3 style={{margin:0,fontSize:"1rem",fontWeight:800,color:"#1E293B",flex:1}}>{selectedEvent.title}</h3>
              <button onClick={()=>setSelectedEvent(null)} style={{background:"#F1F5F9",border:"none",borderRadius:8,padding:"4px 8px",cursor:"pointer",fontWeight:700,color:"#64748B"}}>✕</button>
            </div>
            <p style={{margin:"0 0 6px",fontSize:"0.8125rem",color:"#475569"}}>📅 {new Date(selectedEvent.start_time).toLocaleDateString("en-IN",{weekday:"long",day:"numeric",month:"long"})}</p>
            {!selectedEvent.all_day && <p style={{margin:"0 0 6px",fontSize:"0.8125rem",color:"#475569"}}>🕐 {fmtTime(selectedEvent.start_time)}{selectedEvent.end_time?` — ${fmtTime(selectedEvent.end_time)}`:""}</p>}
            {selectedEvent.meeting_link && (
              <a href={selectedEvent.meeting_link} target="_blank" rel="noreferrer" style={{display:"inline-flex",alignItems:"center",gap:6,background:"#EEF2FF",color:"#4F46E5",padding:"8px 14px",borderRadius:10,fontWeight:700,fontSize:"0.8125rem",textDecoration:"none",margin:"8px 0"}}>📹 Join Meeting</a>
            )}
            {selectedEvent.description && <p style={{margin:"8px 0 0",fontSize:"0.8125rem",color:"#64748B",lineHeight:1.5}}>{selectedEvent.description}</p>}
          </div>
        </div>
      )}

      {/* Header */}
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:16}}>
        <h3 style={{margin:0,fontSize:"1.25rem",fontWeight:800,color:"#1E293B"}}>{MONTHS[currentDate.getMonth()]} {currentDate.getFullYear()}</h3>
        <div style={{display:"flex",gap:4}}>
          <button onClick={()=>setCurrentDate(new Date(currentDate.getFullYear(),currentDate.getMonth()-1,1))} style={{background:"#F1F5F9",border:"none",borderRadius:8,padding:"6px 12px",cursor:"pointer",fontWeight:700,color:"#64748B"}}>‹</button>
          <button onClick={()=>setCurrentDate(new Date())} style={{background:"#F1F5F9",border:"none",borderRadius:8,padding:"6px 12px",cursor:"pointer",fontWeight:700,fontSize:"0.75rem",color:"#64748B"}}>Today</button>
          <button onClick={()=>setCurrentDate(new Date(currentDate.getFullYear(),currentDate.getMonth()+1,1))} style={{background:"#F1F5F9",border:"none",borderRadius:8,padding:"6px 12px",cursor:"pointer",fontWeight:700,color:"#64748B"}}>›</button>
        </div>
      </div>

      {/* Month grid */}
      <div style={{background:"#fff",borderRadius:16,padding:14,boxShadow:"0 2px 12px rgba(0,0,0,0.06)",marginBottom:16}}>
        <div style={{display:"grid",gridTemplateColumns:"repeat(7,1fr)",gap:2,marginBottom:4}}>
          {DAYS.map(d=><div key={d} style={{padding:"6px 0",textAlign:"center",fontSize:"0.6875rem",fontWeight:700,color:"#94A3B8"}}>{d}</div>)}
        </div>
        <div style={{display:"grid",gridTemplateColumns:"repeat(7,1fr)",gap:2}}>
          {monthGrid.map((cell,i)=>{
            const dayEvts=getEventsForDay(cell.date);
            const isToday=sameDay(cell.date,today);
            return (
              <div key={i} className={`sc-cell ${isToday?"today":""} ${!cell.curr?"other":""}`}>
                <div style={{fontSize:"0.75rem",fontWeight:isToday?800:600,color:isToday?"#4F46E5":"#1E293B",marginBottom:3,width:isToday?22:undefined,height:isToday?22:undefined,borderRadius:isToday?"50%":undefined,background:isToday?"#6366F1":undefined,color2:isToday?"#fff":undefined,display:isToday?"flex":undefined,alignItems:isToday?"center":undefined,justifyContent:isToday?"center":undefined,...(isToday?{color:"#fff"}:{})}}>
                  {cell.date.getDate()}
                </div>
                {dayEvts.slice(0,2).map(e=>(
                  <div key={e.id} className="sc-dot" style={{background:e.color+"20",color:e.color}} onClick={()=>setSelectedEvent(e)}>
                    {e.title.length>12?e.title.slice(0,12)+"…":e.title}
                  </div>
                ))}
                {dayEvts.length>2 && <div style={{fontSize:"0.5625rem",color:"#94A3B8",fontWeight:700}}>+{dayEvts.length-2}</div>}
              </div>
            );
          })}
        </div>
      </div>

      {/* Upcoming */}
      <div style={{background:"#fff",borderRadius:16,padding:16,boxShadow:"0 2px 12px rgba(0,0,0,0.06)"}}>
        <h4 style={{margin:"0 0 12px",fontSize:"0.875rem",fontWeight:800,color:"#1E293B"}}>📅 Upcoming</h4>
        {upcoming.length===0 ? (
          <p style={{fontSize:"0.8125rem",color:"#94A3B8",textAlign:"center",padding:"16px 0"}}>No upcoming events</p>
        ) : (
          <div style={{display:"flex",flexDirection:"column",gap:8}}>
            {upcoming.map(e=>(
              <div key={e.id} onClick={()=>setSelectedEvent(e)}
                style={{padding:"10px 14px",borderRadius:12,borderLeft:`4px solid ${e.color}`,background:"#FAFBFC",cursor:"pointer",transition:"all .15s"}}
                onMouseEnter={ev=>(ev.currentTarget.style.boxShadow="0 4px 12px rgba(0,0,0,0.08)")}
                onMouseLeave={ev=>(ev.currentTarget.style.boxShadow="none")}>
                <div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}>
                  <p style={{margin:0,fontSize:"0.8125rem",fontWeight:700,color:"#1E293B"}}>
                    {TYPE_ICONS[e.event_type]||"📅"} {e.title}
                  </p>
                  {e.meeting_link && <span style={{fontSize:"0.6875rem",color:"#4F46E5",fontWeight:700}}>📹 Link</span>}
                </div>
                <p style={{margin:"2px 0 0",fontSize:"0.6875rem",color:"#94A3B8"}}>
                  {new Date(e.start_time).toLocaleDateString("en-IN",{day:"numeric",month:"short"})}
                  {!e.all_day && ` · ${fmtTime(e.start_time)}`}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}