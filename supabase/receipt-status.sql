create function cake_po.receipt_status(p_code text, p_proof_path text)
returns text language sql stable security definer set search_path = ''
as $$
  select o.status::text from cake_po.orders o
  where o.code = p_code and o.proof_path = p_proof_path
    and p_proof_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.jpg$'
$$;
revoke all on function cake_po.receipt_status(text,text) from public;
grant execute on function cake_po.receipt_status(text,text) to anon, authenticated;

