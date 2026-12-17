import {
  CalendarDays,
  Check,
  MousePointer2,
  PanelsTopLeft,
  Users,
} from "lucide-react";
import styles from "./browser-demo.module.css";

const hours = [9, 10, 11];
const rooms = [
  { name: "Cedar", seats: 4, available: [9, 10] },
  { name: "Maple", seats: 6, available: [10, 11] },
  { name: "Birch", seats: 8, available: [9, 11] },
];

export function BrowserDemo() {
  return (
    <div className={styles.demo}>
      <p className={styles.request}>Book a room for six at 10 AM.</p>
      <div className={styles.launch} aria-hidden="true">
        <PanelsTopLeft size={18} /> Opening browser…
      </div>
      <div className={styles.portal}>
        <div className={styles.bar}>
          <span aria-hidden="true" />
          <div className={styles.url}>office.example.com/rooms</div>
        </div>
        <div className={styles.schedule} aria-hidden="true">
          <div className={styles.grid}>
            <b>Rooms</b>
            {hours.map((time) => (
              <span key={time}>{time} AM</span>
            ))}
          </div>
          {rooms.map(({ name, seats, available }) => (
            <div className={styles.grid} key={name}>
              <div className={styles.room}>
                {name} <Users size={12} /> {seats}
              </div>
              {hours.map((hour) => {
                const open = available.includes(hour);
                const match = name === "Maple" && hour === 10;
                return (
                  <span
                    key={hour}
                    className={
                      !open ? styles.busy : match ? styles.match : styles.open
                    }
                  >
                    {open && "Book"}
                    {match && (
                      <MousePointer2 size={19} className={styles.pointer} />
                    )}
                  </span>
                );
              })}
            </div>
          ))}
        </div>
        <div className={styles.receipt}>
          <div className={styles.confirmed}>
            <Check size={15} /> Room booked
          </div>
          <div className={styles.event}>
            <CalendarDays size={23} />
            <div>
              <b>Maple · 6 seats</b>
              <p>Today, 10:00 – 11:00 AM</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
