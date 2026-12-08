// Sample timetable used for the demo and for "Load sample classes". Names are invented.
import { emptyState, upsertClass } from './core.js';

export function demoState() {
  const s = emptyState();
  s.settings = { ...s.settings, title: 'Swaralipi Music Classes', teacher: 'Mrs. Ghosh', dayStart: '08:00', dayEnd: '20:30' };
  const add = (o) => upsertClass(s, o);
  add({ type: 'individual', name: 'Riya', students: ['Riya'], days: [0, 2], start: '17:00', end: '18:00', remarks: 'Hindustani vocal · beginner', mode: 'offline' });
  add({ type: 'individual', name: 'Kabir', students: ['Kabir'], days: [0], start: '18:30', end: '19:30', remarks: 'Harmonium', mode: 'offline' });
  add({ type: 'batch', name: 'Beginners', students: ['Rhea', 'Sanya', 'Meera'], days: [1, 3], start: '16:00', end: '17:00', remarks: 'Sargam and alankaar', mode: 'offline' });
  add({ type: 'individual', name: 'Aritra', students: ['Aritra'], days: [1], start: '18:30', end: '19:30', remarks: 'Online · Bangalore', mode: 'online' });
  add({ type: 'individual', name: 'Mrs. Sen', students: ['Mrs. Sen'], days: [3], start: '11:00', end: '12:00', remarks: 'Nazrul geeti', mode: 'offline' });
  add({ type: 'batch', name: 'Rabindrasangeet', students: ['Ishita', 'Ananya', 'Debjani', 'Poulami'], days: [4, 6], start: '17:30', end: '19:00', remarks: 'Intermediate', mode: 'offline' });
  add({ type: 'individual', name: 'Rohan', students: ['Rohan'], days: [5], start: '10:00', end: '11:00', remarks: 'Harmonium · grade 2 exam in March', mode: 'offline' });
  add({ type: 'batch', name: 'Little Notes', students: ['Tia', 'Arjun', 'Mishti', 'Ved', 'Oishee'], days: [5], start: '16:00', end: '17:00', remarks: 'Kids, 6–9 years', mode: 'offline' });
  add({ type: 'individual', name: 'Ishaan', students: ['Ishaan'], days: [2, 4], start: '19:30', end: '20:15', remarks: 'Online', mode: 'online' });
  s.students.find((x) => x.name === 'Riya').phone = '98300 00000';
  return s;
}
