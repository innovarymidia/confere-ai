-- Migração: Integração OAuth 2.0 (Mercado Livre e Shopee)
-- Amazon permanece em auditoria manual via planilha (audits aceita amazon).
-- Tokens de acesso e refresh ficam 100% restritos à service_role (nunca trafegam para o navegador).

-- Permite auditorias da Amazon na tabela audits
ALTER TABLE public.audits DROP CONSTRAINT IF EXISTS audits_platform_check;
ALTER TABLE public.audits
  ADD CONSTRAINT audits_platform_check CHECK (platform IN ('mercadolivre', 'shopee', 'amazon'));

CREATE TABLE IF NOT EXISTS public.oauth_states (
  state TEXT PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  platform TEXT NOT NULL CHECK (platform IN ('mercadolivre', 'shopee')),
  redirect_uri TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_oauth_states_expires_at ON public.oauth_states(expires_at);

CREATE TABLE IF NOT EXISTS public.marketplace_connections (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  platform TEXT NOT NULL CHECK (platform IN ('mercadolivre', 'shopee')),
  seller_id TEXT NOT NULL,
  seller_nickname TEXT,
  access_token TEXT NOT NULL,
  refresh_token TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  extra_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_synced_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, platform, seller_id)
);

CREATE INDEX IF NOT EXISTS idx_marketplace_connections_user_id ON public.marketplace_connections(user_id);

-- Habilita RLS restritivo: nenhum cliente (anon/authenticated) lê tokens diretamente
ALTER TABLE public.oauth_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.marketplace_connections ENABLE ROW LEVEL SECURITY;

-- Permite que o usuário desconecte sua própria loja
DROP POLICY IF EXISTS "Users can delete own marketplace connections" ON public.marketplace_connections;
CREATE POLICY "Users can delete own marketplace connections"
  ON public.marketplace_connections FOR DELETE
  USING (auth.uid() IS NOT NULL AND user_id = auth.uid());

-- RPC segura para o frontend listar apenas metadados públicos da conexão (sem tokens)
CREATE OR REPLACE FUNCTION public.get_my_marketplace_connections()
RETURNS TABLE (
  id UUID,
  platform TEXT,
  seller_id TEXT,
  seller_nickname TEXT,
  last_synced_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
AS $func$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    c.id,
    c.platform,
    c.seller_id,
    c.seller_nickname,
    c.last_synced_at,
    c.expires_at,
    c.created_at
  FROM public.marketplace_connections c
  WHERE c.user_id = auth.uid()
  ORDER BY c.created_at DESC;
END;
$func$;

GRANT EXECUTE ON FUNCTION public.get_my_marketplace_connections() TO authenticated;
