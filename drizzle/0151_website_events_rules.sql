-- Platform data (ADR-149), like website_enquiries: written by the website's counter and read by
-- platform owners, both on the server's privileged connection. RLS on with no policies, and no
-- grants, so neither the public API nor a signed-in business user can read or write it.
ALTER TABLE "website_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON "website_events" FROM anon, authenticated;
