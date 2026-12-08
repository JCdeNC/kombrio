-- Kombrio v204 (08/12/2026, demande de JC) : NOTIFICATION PUSH AU GUIDE QUAND SON VIREMENT PART.
--   Dès qu'un virement passe « payé » (confirmation Asaas automatique ou saisie à la main), le guide reçoit une notification
--   dans sa langue : montant net, clé Pix masquée, n° du virement ; un clic ouvre le détail (#/repasse/<id>).
--   Seulement s'il a activé les notifications (script 127) ; l'e-mail habituel (script 031) part toujours.
-- Peut être relancé sans danger.

-- Montant lisible « R$ 1.234,56 » sans dépendre des réglages de la base.
create or replace function public.brl_txt(p_cents bigint) returns text language sql immutable as $$
  select 'R$ ' || regexp_replace((abs(coalesce(p_cents, 0)) / 100)::text, '(\d)(?=(\d{3})+$)', '\1.', 'g')
         || ',' || lpad((abs(coalesce(p_cents, 0)) % 100)::text, 2, '0')
$$;

create or replace function public.payout_push_paid() returns trigger
language plpgsql security definer set search_path = public as $$
declare g guides; l text; a text; k text;
begin
  if new.status = 'paid' and old.status is distinct from 'paid' then
    begin
      select * into g from guides where id = new.guide_id;
      l := coalesce(nullif(g.lang, ''), 'pt');
      a := brl_txt(new.amount_cents);
      k := coalesce(nullif(new.key_masked, ''), mask_pix_typed(g.pix_key, g.pix_key_type));
      perform queue_push(new.guide_id,
        case l when 'fr' then 'Virement envoyé : ' || a when 'en' then 'Payment sent: ' || a when 'es' then 'Pago enviado: ' || a
               when 'de' then 'Auszahlung gesendet: ' || a else 'Repasse enviado: ' || a end,
        case l when 'fr' then 'Kombrio a envoyé ' || a || ' sur votre clé Pix ' || k || ' (virement nº ' || new.num || ').'
               when 'en' then 'Kombrio sent ' || a || ' to your Pix key ' || k || ' (payment no. ' || new.num || ').'
               when 'es' then 'Kombrio envió ' || a || ' a su clave Pix ' || k || ' (pago n.º ' || new.num || ').'
               when 'de' then 'Kombrio hat ' || a || ' an Ihren Pix-Schlüssel ' || k || ' gesendet (Auszahlung Nr. ' || new.num || ').'
               else 'A Kombrio enviou ' || a || ' para a sua chave Pix ' || k || ' (repasse nº ' || new.num || ').' end,
        'https://app.kombrio.com.br/guide/#/repasse/' || new.id);
    exception when others then null;   -- la notification ne bloque jamais le paiement
    end;
  end if;
  return null;
end $$;
drop trigger if exists payouts_push_paid on payouts;
create trigger payouts_push_paid after update of status on payouts for each row execute function public.payout_push_paid();

select brl_txt(712) as exemple_1, brl_txt(123456789) as exemple_2,
       log_event('admin', 'v204_push_paid_installed', null, null, null, jsonb_build_object('script', 128)) as journal;
