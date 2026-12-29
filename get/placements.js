/*
  QR CODE PLACEMENTS: the ONE list of short links (web.talk-wide.com/b1, /b2, /f1 …).

  To add a placement, copy a line and change it:
    code   the short link. One or two letters + a number, lowercase: b3, f2 …
    ref    the name saved with every scan and sent to the app stores.
           Letters, numbers, "-", "_" and "." only, 40 characters at most.
           NEVER change it once a code is in use, or its history splits in two.
    label  the name you see in /admin/ → Links.
    start  the day it went up, as "YYYY-MM-DD" (Lagos time). Used for "days live".
           Leave it as "" to count from the day of the first scan.

  Keep each placement on ONE line, with every value in "double quotes".
  b1, b2 and f1 are ALREADY PRINTED: don't change their code or ref.

  Read by get/index.php (redirects) and admin/admin.js (dashboard).
*/
window.TALK_PLACEMENTS = [
  { code: "b1", ref: "unec-banner1", label: "UNEC billboard 1", start: "" },
  { code: "b2", ref: "unec-banner2", label: "UNEC billboard 2", start: "" },
  { code: "f1", ref: "flyers", label: "Flyers", start: "" },
];
