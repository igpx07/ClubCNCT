-- Optional demo content. All names and activities below are fictional examples,
-- explicitly labelled as demonstrations, and are not official BMSCE listings.
insert into public.clubs(name,slug,category,short_description,description,mission,activities,interests,verified,is_active,recruitment_status)
values
('Demo · Circuit Lab','demo-circuit-lab','Technical','A sample club exploring electronics and embedded systems.','Demonstration listing only. Replace this copy with information supplied by an authorized club manager.','Learn by prototyping, sharing, and iterating.','{"Build nights","Intro workshops","Project showcases"}','{"electronics","robotics","embedded systems"}',false,true,'closed'),
('Demo · Open Canvas','demo-open-canvas','Arts','A sample creative community for illustration, design and visual storytelling.','Demonstration listing only. Replace this copy with information supplied by an authorized club manager.','Make space for ideas and help them take shape.','{"Open studio","Skill shares","Student showcase"}','{"design","illustration","visual arts"}',false,true,'closed'),
('Demo · Green Steps','demo-green-steps','Social Service','A sample student group exploring sustainability on campus.','Demonstration listing only. Replace this copy with information supplied by an authorized club manager.','Turn small campus ideas into practical experiments.','{"Campus projects","Community workshops"}','{"sustainability","community","environment"}',false,true,'closed'),
('Demo · Foundry','demo-foundry','Entrepreneurship','A sample space for curious builders and early-stage ideas.','Demonstration listing only. Replace this copy with information supplied by an authorized club manager.','Help student ideas find their first prototype.','{"Idea sessions","Pitch practice","Peer feedback"}','{"startups","product","business"}',false,true,'closed')
on conflict(slug) do nothing;

insert into public.events(club_id,title,description,category,starts_at,ends_at,venue,status,created_by)
select id,'DEMO · Campus Ideas Session','Sample upcoming event copy. Replace this with a real club event before publishing.','Workshop','2027-01-18 10:00:00+05:30','2027-01-18 12:00:00+05:30','Demo venue · BMSCE','draft',(select id from public.profiles where platform_role='admin' order by created_at limit 1)
from public.clubs where slug='demo-foundry' and exists(select 1 from public.profiles where platform_role='admin')
on conflict do nothing;
