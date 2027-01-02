# Jubail, 2 Jan 2027: posted 41 minutes after the picture

The owner: many fires come late; channels with a similar tool post more than half an hour earlier, Jubail for one.

## What happened (UTC; Baghdad is +3)
| | |
|---|---|
| 17:00 | official fire symbol, 87 MW at 27.03 N 49.54 E (usual here 19 MW, the busy-day habit 49 MW) |
| 17:10 | 153 MW: the first reading over twice the habit |
| 17:20 | 75 MW, under twice the habit: not counted |
| 17:30 | 138 MW: the second reading, which the rule asks for |
| 17:51:35 | posted («حرارة غير معتادة …», «مرجّح»), in the check that read the 17:30 picture |

## Where the time goes (measured by `python -m rasad latency`, probe run 53336883543)
- **The official fire symbols of Meteosat-12 (`mtg_fd:frp`) come out 20-26 minutes after their time.** With the
  two pictures the rules ask for, 30-40 minutes is the floor of any alert built on them.
- The Fire Temperature picture (`mtg_fd:rgb_firetemperature`) comes out 8-10 minutes after its time. The same
  heat is in it from 17:10: red at its top (rise 252 of 255), glow 184.
- Meteosat-9's symbols (`msg_iodc:fire`) come out within 1-3 minutes, but show only the strongest fires: nothing at
  Jubail in 9 pictures.
- Rasad already reads the Fire Temperature picture over Jubail every 10 minutes (`site_east_sa`) and leaves this
  heat out as «heat seen here before»: a usual flare. The surge rule needs megawatts, so it waits for the symbols.

Rasad's own part was small: each new slot cost a check sixteen requests for symbols that could not be there yet, a
product was read over two or three checks (20 images at most), and up to 150 s passed before the next check.

## What changed
1. The fire symbols are read whole in the first check after they come out; the loop asks between checks and starts
   one at once (`geocollect.new_picture_out`). Minutes, not half an hour.
2. **The silent trial of early surges** (`seawatch.site_surge_rise`, `note_surges`): a usual flare at a great
   energy site whose picture rises by 60 levels with a glow of 20 is kept in `state["surge_trial"]` with when it
   was seen (`seen`), the second picture (`second`), and the post it would have beaten (`engine.match_surges`).
   The app shows it in the event's details. Nothing is posted, no verdict changes.

## Replay of the trial
Seven whole nights at all ten sites (26 Dec - 1 Jan, 15:30-03:00 UTC) and the evening of Jubail, printed from a rise
of 40 (probe runs 53340560407 and 53341741124; the second was cut by its 40-minute limit, older nights not done):
- Jubail: six pictures in a row from 17:10, rise 249-253, glow 62-216; one alone at 16:30, 6.5 km east, rise 147.
- everything else: 19 pictures, the strongest 84 (glow 38). Five reached 60 with a glow of 20, none of them in two
  pictures in a row.

- Ras Laffan, the same evening (run 53346658869; official symbols 90 MW, posted 16:43): five pictures in a row from
  16:20, rise 131-202.

So two pictures in a row at 60 gave the two surges that were posted and nothing else in that week. Ras Laffan would have
gained only about 4 minutes with two pictures (16:39), 14 with one. Two cases are few: how many real surges it misses
is not known yet, and the log is there to show it.

At Jubail: seen about 17:19, a second picture about 17:29, against the post at 17:51: 22 minutes earlier with two
pictures, 32 with one.

## Before it may post
- the log read against the channel for some days;
- the level decided on it (the trial keeps 60 so that the log shows what a lower level would bring);
- an independent review, and the owner's yes. It is night only, at the ten sites; by day sunlight is in the same colour.
