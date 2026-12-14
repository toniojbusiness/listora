-- The typed payouts stay, standing in for the fees on the statement only, as before. The fee
-- lines they wrote stay too, as the sales' actual fees: the estimates they replaced are gone.
alter table consignment_site_payout
  drop constraint consignment_site_payout_fee_line_fkey,
  drop constraint consignment_site_payout_account_id_fee_line_id_key,
  drop column fee_line_id;
