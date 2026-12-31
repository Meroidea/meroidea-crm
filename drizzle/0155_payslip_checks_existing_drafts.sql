-- Drafts made before these notes were saved: a zero nobody typed may be tax that could not be
-- worked out, so ask for it to be entered or confirmed before release.
update payslips
set tax_note = 'This draft was made before tax notes were kept. Enter the tax, or confirm that none is due.'
where status = 'draft' and tax_withheld = 0 and not tax_manual and gross > 0;
