/**
 * Realistic university notes used by Vitest and the in-app self-test
 * (/app/?selftest). In-memory only: never saved anywhere.
 */
export interface StudyFixture {
  id: string;
  title: string;
  body: string;
  lang?: 'en' | 'ta' | 'hi';
  private?: boolean;
  /** Facts a correct summary should keep (checked loosely). */
  mustKeep?: string[];
  /** Best diagram type for this note. */
  diagram?: 'mindmap' | 'pie' | 'flow' | 'timeline' | 'table' | 'concept';
}

export const CS_SCHEDULING: StudyFixture = {
  id: 'cs-scheduling',
  title: 'OS Lecture 7: CPU scheduling',
  body: `Goals of the scheduler: CPU utilisation, throughput, turnaround time, waiting time and response time.

FCFS (first come, first served) runs processes in arrival order. It is simple but suffers from the convoy effect: short jobs wait behind long ones.

SJF (shortest job first) gives the minimum average waiting time, but it needs to know the next CPU burst length. The burst is estimated with exponential averaging: t(n+1) = a * t(n) + (1 - a) * tau(n).

Round Robin gives each process a time quantum q. If q is too large, RR behaves like FCFS. If q is too small, context-switch overhead dominates. Rule of thumb: 80% of CPU bursts should be shorter than q.

Priority scheduling can starve low-priority processes. Aging fixes starvation by slowly raising the priority of waiting processes.

Worked example: P1 burst 24, P2 burst 3, P3 burst 3, all arriving at time 0. With FCFS the waiting times are 0, 24 and 27, so the average is 17. With SJF the order is P2, P3, P1 and the average waiting time is 3.

Exam: the professor said RR quantum choice and the convoy effect are on the midterm.`,
  lang: 'en',
  mustKeep: ['convoy', 'quantum', '80%', '17', 'aging'],
  diagram: 'table',
};

export const BIO_CELL_CYCLE: StudyFixture = {
  id: 'bio-cell-cycle',
  title: 'BIO 110: The cell cycle',
  body: `The cell cycle has two main parts: interphase and the mitotic (M) phase.

Interphase has three stages. G1: the cell grows and makes proteins. S phase: DNA is replicated, so each chromosome becomes two sister chromatids. G2: the cell grows more and prepares for division.

Mitosis has four stages in order:
1. Prophase: chromatin condenses into chromosomes and the spindle starts to form.
2. Metaphase: chromosomes line up at the metaphase plate.
3. Anaphase: sister chromatids are pulled to opposite poles.
4. Telophase: nuclear envelopes re-form around the two sets of chromosomes.
Cytokinesis then divides the cytoplasm into two daughter cells.

Checkpoints: the G1 checkpoint checks cell size and DNA damage; the G2 checkpoint checks that DNA replication is complete; the spindle (M) checkpoint checks that every chromosome is attached to the spindle.

Cancer cells ignore checkpoints, so they divide without control. p53 is a tumour-suppressor protein that stops the cycle at G1 when DNA is damaged.

A typical human cell takes about 24 hours to complete one cycle; mitosis itself takes about 1 hour.`,
  lang: 'en',
  mustKeep: ['prophase', 'metaphase', 'anaphase', 'telophase', 'p53'],
  diagram: 'flow',
};

export const ECON_SUPPLY_DEMAND: StudyFixture = {
  id: 'econ-supply-demand',
  title: 'ECON 101: Supply and demand',
  body: `Law of demand: when price rises, quantity demanded falls (all else equal). Law of supply: when price rises, quantity supplied rises.

Equilibrium is where quantity demanded equals quantity supplied. In the coffee example, demand is Qd = 100 - 2P and supply is Qs = 20 + 2P. Setting them equal gives P = 20 and Q = 60.

A price ceiling below equilibrium (for example $15) causes a shortage. A price floor above equilibrium causes a surplus.

Price elasticity of demand: Ed = %ΔQ / %ΔP. If |Ed| > 1 demand is elastic; if |Ed| < 1 it is inelastic.

Household budget survey from the tutorial (share of monthly spending): housing 40%, food 25%, transport 15%, entertainment 10%, savings 10%.

Shifts vs movements: a change in price moves along the curve; a change in income, tastes or the price of related goods shifts the whole curve.

Case study: the campus coffee cart pays a fixed rent of $4,000 per semester, so it only breaks even if it sells enough cups at the equilibrium price.

The tutor said a typical exam question gives two equations and asks for the equilibrium price and quantity.`,
  lang: 'en',
  mustKeep: ['P = 20', 'Q = 60', '40%', 'shortage', 'surplus'],
  diagram: 'pie',
};

export const HISTORY_TIMELINE: StudyFixture = {
  id: 'history-timeline',
  title: 'HIST 204: Road to Indian independence',
  body: `1857: the Indian Rebellion begins at Meerut; afterwards the British Crown takes direct control from the East India Company (1858).
1885: the Indian National Congress is founded in Bombay.
1905: the partition of Bengal triggers the Swadeshi movement and boycotts of British goods.
1919: the Jallianwala Bagh massacre in Amritsar turns many moderates against British rule.
1920: Gandhi launches the Non-Cooperation Movement.
1930: the Salt March to Dandi starts the Civil Disobedience Movement.
1942: the Quit India Movement demands an immediate end to British rule.
1947: India becomes independent on 15 August; the partition creates India and Pakistan.

Themes for the essay question: mass non-violent protest, the role of the Congress, and how partition shaped independence.`,
  lang: 'en',
  mustKeep: ['1857', '1885', '1930', '1947', 'Salt March'],
  diagram: 'timeline',
};

export const MATHS_DERIVATION: StudyFixture = {
  id: 'maths-derivation',
  title: 'MATH 120: Derivative of x^2 from first principles',
  body: `Definition: the derivative is f'(x) = lim h->0 (f(x+h) - f(x)) / h.

Derivation for f(x) = x^2:
Step 1: f(x+h) = (x+h)^2 = x^2 + 2xh + h^2.
Step 2: f(x+h) - f(x) = 2xh + h^2.
Step 3: divide by h to get 2x + h.
Step 4: let h -> 0, so f'(x) = 2x.

Check: at x = 3 the slope of the tangent is 6.

Power rule (general result): d/dx x^n = n x^(n-1). The x^2 case is n = 2.

Common mistake: forgetting the 2xh cross term when expanding (x+h)^2.`,
  lang: 'en',
  mustKeep: ['2x', 'x = 3', '6', 'cross term'],
  diagram: 'flow',
};

export const MESSY_LECTURE: StudyFixture = {
  id: 'messy-lecture',
  title: 'networks lec 3 (messy)',
  body: `- tcp vs udp!!
- tcp = reliable, ordered, connection (3-way handshake SYN, SYN-ACK, ACK)
- udp = no handshake, no guarantee, faster -> video calls, DNS, games
- flow ctrl = receiver window (rwnd), dont overwhelm receiver
- congestion ctrl = cwnd, slow start doubles cwnd each RTT until ssthresh
- on packet loss: cwnd halves (AIMD)
- ports: http 80, https 443, dns 53
- prof: "know the handshake + AIMD for quiz 2"
- ?? does QUIC use udp -> yes, check textbook ch 3.7`,
  lang: 'en',
  mustKeep: ['SYN', 'AIMD', '443', 'slow start'],
  diagram: 'table',
};

export const TAMIL_NOTE: StudyFixture = {
  id: 'tamil-photosynthesis',
  title: 'ஒளிச்சேர்க்கை',
  body: `ஒளிச்சேர்க்கை என்பது தாவரங்கள் சூரிய ஒளியைப் பயன்படுத்தி உணவைத் தயாரிக்கும் செயல்முறை ஆகும்.
இது இலைகளில் உள்ள பச்சையத்தில் (குளோரோபில்) நடைபெறுகிறது.
தேவையானவை: கார்பன் டை ஆக்சைடு, நீர் மற்றும் சூரிய ஒளி.
விளைவுகள்: குளுக்கோஸ் மற்றும் ஆக்சிஜன்.
இரண்டு நிலைகள் உள்ளன: ஒளி சார்ந்த வினைகள் மற்றும் கால்வின் சுழற்சி.`,
  lang: 'ta',
  mustKeep: ['குளோரோபில்'],
  diagram: 'mindmap',
};

export const HINDI_NOTE: StudyFixture = {
  id: 'hindi-democracy',
  title: 'लोकतंत्र',
  body: `लोकतंत्र वह शासन प्रणाली है जिसमें जनता अपने प्रतिनिधि चुनती है।
भारत का संविधान 26 जनवरी 1950 को लागू हुआ।
लोकतंत्र की तीन शाखाएँ हैं: विधायिका, कार्यपालिका और न्यायपालिका।
चुनाव हर 5 साल में होते हैं।
मौलिक अधिकार नागरिकों की स्वतंत्रता की रक्षा करते हैं।`,
  lang: 'hi',
  mustKeep: ['1950'],
  diagram: 'mindmap',
};

/** A note about three times the on-device budget (map-reduce test). */
export function longFixture(budget: number): StudyFixture {
  const parts = [CS_SCHEDULING, BIO_CELL_CYCLE, ECON_SUPPLY_DEMAND, HISTORY_TIMELINE, MATHS_DERIVATION, MESSY_LECTURE];
  let body = '';
  let i = 0;
  while (body.length < budget * 3) {
    const p = parts[i % parts.length];
    body += `${body ? '\n\n' : ''}## Part ${i + 1}: ${p.title}\n\n${p.body}`;
    i++;
  }
  return { id: 'long-3x', title: 'Semester revision pack (very long)', body, lang: 'en', diagram: 'mindmap' };
}

export const STUDY_FIXTURES: StudyFixture[] = [CS_SCHEDULING, BIO_CELL_CYCLE, ECON_SUPPLY_DEMAND, HISTORY_TIMELINE, MATHS_DERIVATION, MESSY_LECTURE, TAMIL_NOTE, HINDI_NOTE];
