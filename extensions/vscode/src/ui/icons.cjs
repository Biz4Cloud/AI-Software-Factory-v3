/** Stroke icons on a 24×24 grid. They are always decoration next to a text label. */
const paths={
 overview:'M4 13h6V4H4zM14 20h6v-9h-6zM4 20h6v-3H4zM14 7h6V4h-6z',plan:'M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2',
 requests:'M4 5h16v11H10l-5 4v-4H4zM8 9h8M8 12h5',decisions:'M12 3l9 9-9 9-9-9zM12 8v5M12 16v.01',
 agents:'M7 8h10v9H7zM12 8V4M4 12v3M20 12v3M10 12v.01M14 12v.01M9 20h6',reports:'M4 20h16M7 16v-5M12 16V6M17 16v-8',settings:'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4',
 clock:'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16M12 8v4l3 2',play:'M8 5l11 7-11 7z',eye:'M3 12s3-6 9-6 9 6 9 6-3 6-9 6-9-6-9-6M12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4',
 check:'M5 12l5 5 9-10',cross:'M6 6l12 12M18 6L6 18',dash:'M6 12h12',plus:'M12 5v14M5 12h14',
 pause:'M9 5v14M15 5v14',stop:'M7 7h10v10H7z',hand:'M8 12V6a1.5 1.5 0 0 1 3 0v5V4.5a1.5 1.5 0 0 1 3 0V11V6a1.5 1.5 0 0 1 3 0v8a6 6 0 0 1-6 6h-1a6 6 0 0 1-5-3l-2.500-4a1.500 1.500 0 0 1 2.500-1.500z',refresh:'M19 8a8 8 0 1 0 1 6M20 4v5h-5',arrow:'M5 12h14M13 6l6 6-6 6',factory:'M3 21V10l6 4V8l6 4V3h4l2 18z'
};
const icon=(name,size=16)=>'<svg class="icon" aria-hidden="true" width="'+size+'" height="'+size+'" viewBox="0 0 24 24"><path d="'+paths[name]+'"></path></svg>';
module.exports={icon,paths};
