# /studies

Versioned JSON studies for the prototype dashboard. Each file is one study;
the schema lives in `apps/web/lib/types.ts::Study`.

**No study is published.** The only file this folder ever held was an example
with invented readings and no samples behind it. It was removed on
26 December 2026, because the dashboard rendered it as if it were a finding.

A study belongs here only when every number in it can be traced to
measurements that exist, and after someone qualified has read it.

The dashboard reads this folder through server-side `fs` access at build and
request time. With the folder empty it shows "No studies published yet".
