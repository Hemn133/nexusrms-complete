--
-- PostgreSQL database dump
--

\restrict TaciDmLF7dIJI4YselQtoojbmHkPojRpqif08tBdWrCrzSlIgE1kcugRFdAPDKd

-- Dumped from database version 18.4
-- Dumped by pg_dump version 18.4

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: kurdish; Type: COLLATION; Schema: public; Owner: -
--

CREATE COLLATION public.kurdish (provider = icu, locale = 'ckb');


--
-- Name: normalize_digits(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.normalize_digits(input text) RETURNS text
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    AS $$
    SELECT translate(
        input,
        U&'\0660\0661\0662\0663\0664\0665\0666\0667\0668\0669\06F0\06F1\06F2\06F3\06F4\06F5\06F6\06F7\06F8\06F9',
        '01234567890123456789'
    )
$$;


--
-- Name: normalize_text(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.normalize_text(input text) RETURNS text
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    AS $$
    SELECT lower(
        btrim(
            regexp_replace(
                regexp_replace(
                    translate(
                        normalize_digits(input),
                        U&'\064A\0649\0643\06BE\0623\0625\0622\0671\0629',
                        U&'\06CC\06CC\06A9\0647\0627\0627\0627\0627\0647'
                    ),
                    '[\u064B-\u065F\u0670\u0640\u200B-\u200F\u202A-\u202E]',
                    '',
                    'g'
                ),
                '\s+',
                ' ',
                'g'
            )
        )
    )
$$;


--
-- Name: parse_number(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.parse_number(input text) RETURNS numeric
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    AS $_$
    SELECT CASE
        WHEN t.cleaned ~ '^-?[0-9]+(\.[0-9]+)?$' THEN t.cleaned::NUMERIC
        ELSE NULL
    END
    FROM (
        SELECT regexp_replace(
            replace(
                replace(normalize_digits(input), U&'\066B', '.'),
                U&'\066C',
                ''
            ),
            '[,\s]',
            '',
            'g'
        ) AS cleaned
    ) t
$_$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: customer_payments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.customer_payments (
    payment_id integer NOT NULL,
    customer_id integer NOT NULL,
    amount numeric(12,2) NOT NULL,
    paid_on date DEFAULT CURRENT_DATE NOT NULL,
    note character varying(255),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    currency character(3) NOT NULL,
    CONSTRAINT customer_payments_amount_check CHECK ((amount > (0)::numeric)),
    CONSTRAINT customer_payments_currency_check CHECK ((currency = ANY (ARRAY['USD'::bpchar, 'IQD'::bpchar])))
);


--
-- Name: customer_payments_payment_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.customer_payments_payment_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: customer_payments_payment_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.customer_payments_payment_id_seq OWNED BY public.customer_payments.payment_id;


--
-- Name: customers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.customers (
    customer_id integer NOT NULL,
    name character varying(150) NOT NULL,
    phone character varying(30),
    address character varying(255),
    notes text,
    search_text text GENERATED ALWAYS AS (public.normalize_text((((name)::text || ' '::text) || (COALESCE(phone, ''::character varying))::text))) STORED,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT customers_name_check CHECK ((btrim((name)::text) <> ''::text))
);


--
-- Name: customers_customer_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.customers_customer_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: customers_customer_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.customers_customer_id_seq OWNED BY public.customers.customer_id;


--
-- Name: product_units; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.product_units (
    unit_id integer NOT NULL,
    product_id integer NOT NULL,
    unit_name character varying(50) NOT NULL,
    retail_price numeric(12,2) CONSTRAINT product_units_price_usd_not_null NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    stock_quantity numeric(12,3),
    threshold_quantity numeric(12,3),
    threshold_price_usd numeric(12,2),
    wholesale_price numeric(12,2),
    wholesale_min_quantity numeric(12,3),
    CONSTRAINT product_units_price_usd_check CHECK ((retail_price >= (0)::numeric)),
    CONSTRAINT product_units_stock_quantity_check CHECK (((stock_quantity IS NULL) OR (stock_quantity >= (0)::numeric))),
    CONSTRAINT product_units_threshold_price_usd_check CHECK (((threshold_price_usd IS NULL) OR (threshold_price_usd >= (0)::numeric))),
    CONSTRAINT product_units_threshold_quantity_check CHECK (((threshold_quantity IS NULL) OR (threshold_quantity > (0)::numeric))),
    CONSTRAINT product_units_unit_name_check CHECK ((btrim((unit_name)::text) <> ''::text)),
    CONSTRAINT product_units_wholesale_min_quantity_check CHECK (((wholesale_min_quantity IS NULL) OR (wholesale_min_quantity > (0)::numeric))),
    CONSTRAINT product_units_wholesale_price_check CHECK (((wholesale_price IS NULL) OR (wholesale_price >= (0)::numeric))),
    CONSTRAINT unit_wholesale_both_or_neither CHECK (((wholesale_price IS NULL) = (wholesale_min_quantity IS NULL))),
    CONSTRAINT unit_wholesale_not_above_retail CHECK (((wholesale_price IS NULL) OR (wholesale_price <= retail_price)))
);


--
-- Name: product_units_unit_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.product_units_unit_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: product_units_unit_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.product_units_unit_id_seq OWNED BY public.product_units.unit_id;


--
-- Name: products; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.products (
    product_id integer NOT NULL,
    name character varying(150) NOT NULL,
    search_text text GENERATED ALWAYS AS (public.normalize_text((name)::text)) STORED,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    currency character(3) NOT NULL,
    CONSTRAINT products_currency_check CHECK ((currency = ANY (ARRAY['USD'::bpchar, 'IQD'::bpchar]))),
    CONSTRAINT products_name_check CHECK ((btrim((name)::text) <> ''::text))
);


--
-- Name: products_product_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.products_product_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: products_product_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.products_product_id_seq OWNED BY public.products.product_id;


--
-- Name: schema_migrations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.schema_migrations (
    name character varying(200) NOT NULL,
    applied_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.settings (
    key character varying(50) NOT NULL,
    value text NOT NULL
);


--
-- Name: wasl_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.wasl_items (
    wasl_item_id integer NOT NULL,
    wasl_id integer NOT NULL,
    product_id integer,
    product_name character varying(150) NOT NULL,
    unit_name character varying(50),
    quantity numeric(12,3) NOT NULL,
    unit_price numeric(14,2) NOT NULL,
    subtotal numeric(14,2) NOT NULL,
    unit_id integer,
    returned_quantity numeric(12,3) DEFAULT 0 NOT NULL,
    price_type character varying(10),
    CONSTRAINT wasl_items_price_type_check CHECK (((price_type IS NULL) OR ((price_type)::text = ANY ((ARRAY['retail'::character varying, 'wholesale'::character varying, 'manual'::character varying])::text[])))),
    CONSTRAINT wasl_items_product_name_check CHECK ((btrim((product_name)::text) <> ''::text)),
    CONSTRAINT wasl_items_quantity_check CHECK ((quantity > (0)::numeric)),
    CONSTRAINT wasl_items_returned_within_quantity CHECK (((returned_quantity >= (0)::numeric) AND (returned_quantity <= quantity))),
    CONSTRAINT wasl_items_subtotal_check CHECK ((subtotal >= (0)::numeric)),
    CONSTRAINT wasl_items_unit_price_check CHECK ((unit_price >= (0)::numeric))
);


--
-- Name: wasl_items_wasl_item_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.wasl_items_wasl_item_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: wasl_items_wasl_item_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.wasl_items_wasl_item_id_seq OWNED BY public.wasl_items.wasl_item_id;


--
-- Name: wasl_return_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.wasl_return_items (
    return_item_id integer NOT NULL,
    return_id integer NOT NULL,
    wasl_item_id integer NOT NULL,
    quantity numeric(12,3) NOT NULL,
    unit_price numeric(14,2) NOT NULL,
    amount numeric(14,2) NOT NULL,
    CONSTRAINT wasl_return_items_amount_check CHECK ((amount >= (0)::numeric)),
    CONSTRAINT wasl_return_items_quantity_check CHECK ((quantity > (0)::numeric)),
    CONSTRAINT wasl_return_items_unit_price_check CHECK ((unit_price >= (0)::numeric))
);


--
-- Name: wasl_return_items_return_item_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.wasl_return_items_return_item_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: wasl_return_items_return_item_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.wasl_return_items_return_item_id_seq OWNED BY public.wasl_return_items.return_item_id;


--
-- Name: wasl_returns; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.wasl_returns (
    return_id integer NOT NULL,
    wasl_id integer NOT NULL,
    request_id character varying(100) NOT NULL,
    goods_amount numeric(14,2) NOT NULL,
    net_amount numeric(14,2) NOT NULL,
    debt_reduction numeric(14,2) DEFAULT 0 NOT NULL,
    refund_amount numeric(14,2) DEFAULT 0 NOT NULL,
    note character varying(255),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT wasl_returns_debt_reduction_check CHECK ((debt_reduction >= (0)::numeric)),
    CONSTRAINT wasl_returns_goods_amount_check CHECK ((goods_amount >= (0)::numeric)),
    CONSTRAINT wasl_returns_net_amount_check CHECK ((net_amount >= (0)::numeric)),
    CONSTRAINT wasl_returns_net_is_debt_plus_refund CHECK ((net_amount = (debt_reduction + refund_amount))),
    CONSTRAINT wasl_returns_refund_amount_check CHECK ((refund_amount >= (0)::numeric))
);


--
-- Name: wasl_returns_return_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.wasl_returns_return_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: wasl_returns_return_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.wasl_returns_return_id_seq OWNED BY public.wasl_returns.return_id;


--
-- Name: wasls; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.wasls (
    wasl_id integer NOT NULL,
    customer_name character varying(150),
    subtotal numeric(14,2) NOT NULL,
    discount numeric(14,2) DEFAULT 0 NOT NULL,
    total numeric(14,2) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    customer_id integer,
    sale_type character varying(10) DEFAULT 'cash'::character varying NOT NULL,
    exchange_rate numeric(10,2) DEFAULT 1700,
    currency character(3) NOT NULL,
    CONSTRAINT wasls_credit_has_customer CHECK ((((sale_type)::text = 'cash'::text) OR (customer_id IS NOT NULL))),
    CONSTRAINT wasls_credit_has_no_discount CHECK ((((sale_type)::text = 'cash'::text) OR (discount = (0)::numeric))),
    CONSTRAINT wasls_currency_check CHECK ((currency = ANY (ARRAY['USD'::bpchar, 'IQD'::bpchar]))),
    CONSTRAINT wasls_discount_check CHECK ((discount >= (0)::numeric)),
    CONSTRAINT wasls_exchange_rate_check CHECK (((exchange_rate IS NULL) OR (exchange_rate > (0)::numeric))),
    CONSTRAINT wasls_sale_type_check CHECK (((sale_type)::text = ANY ((ARRAY['cash'::character varying, 'credit'::character varying])::text[]))),
    CONSTRAINT wasls_subtotal_check CHECK ((subtotal >= (0)::numeric)),
    CONSTRAINT wasls_total_check CHECK ((total >= (0)::numeric))
);


--
-- Name: wasls_wasl_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.wasls_wasl_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: wasls_wasl_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.wasls_wasl_id_seq OWNED BY public.wasls.wasl_id;


--
-- Name: customer_payments payment_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customer_payments ALTER COLUMN payment_id SET DEFAULT nextval('public.customer_payments_payment_id_seq'::regclass);


--
-- Name: customers customer_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customers ALTER COLUMN customer_id SET DEFAULT nextval('public.customers_customer_id_seq'::regclass);


--
-- Name: product_units unit_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_units ALTER COLUMN unit_id SET DEFAULT nextval('public.product_units_unit_id_seq'::regclass);


--
-- Name: products product_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.products ALTER COLUMN product_id SET DEFAULT nextval('public.products_product_id_seq'::regclass);


--
-- Name: wasl_items wasl_item_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.wasl_items ALTER COLUMN wasl_item_id SET DEFAULT nextval('public.wasl_items_wasl_item_id_seq'::regclass);


--
-- Name: wasl_return_items return_item_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.wasl_return_items ALTER COLUMN return_item_id SET DEFAULT nextval('public.wasl_return_items_return_item_id_seq'::regclass);


--
-- Name: wasl_returns return_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.wasl_returns ALTER COLUMN return_id SET DEFAULT nextval('public.wasl_returns_return_id_seq'::regclass);


--
-- Name: wasls wasl_id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.wasls ALTER COLUMN wasl_id SET DEFAULT nextval('public.wasls_wasl_id_seq'::regclass);


--
-- Name: customer_payments customer_payments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customer_payments
    ADD CONSTRAINT customer_payments_pkey PRIMARY KEY (payment_id);


--
-- Name: customers customers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customers
    ADD CONSTRAINT customers_pkey PRIMARY KEY (customer_id);


--
-- Name: product_units product_units_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_units
    ADD CONSTRAINT product_units_pkey PRIMARY KEY (unit_id);


--
-- Name: products products_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.products
    ADD CONSTRAINT products_pkey PRIMARY KEY (product_id);


--
-- Name: schema_migrations schema_migrations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.schema_migrations
    ADD CONSTRAINT schema_migrations_pkey PRIMARY KEY (name);


--
-- Name: settings settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.settings
    ADD CONSTRAINT settings_pkey PRIMARY KEY (key);


--
-- Name: wasl_items wasl_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.wasl_items
    ADD CONSTRAINT wasl_items_pkey PRIMARY KEY (wasl_item_id);


--
-- Name: wasl_return_items wasl_return_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.wasl_return_items
    ADD CONSTRAINT wasl_return_items_pkey PRIMARY KEY (return_item_id);


--
-- Name: wasl_returns wasl_returns_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.wasl_returns
    ADD CONSTRAINT wasl_returns_pkey PRIMARY KEY (return_id);


--
-- Name: wasl_returns wasl_returns_request_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.wasl_returns
    ADD CONSTRAINT wasl_returns_request_id_key UNIQUE (request_id);


--
-- Name: wasls wasls_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.wasls
    ADD CONSTRAINT wasls_pkey PRIMARY KEY (wasl_id);


--
-- Name: idx_customer_payments_customer; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_customer_payments_customer ON public.customer_payments USING btree (customer_id, paid_on);


--
-- Name: idx_customers_search_text; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_customers_search_text ON public.customers USING btree (search_text);


--
-- Name: idx_product_units_product_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_product_units_product_id ON public.product_units USING btree (product_id);


--
-- Name: idx_products_search_text; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_products_search_text ON public.products USING btree (search_text);


--
-- Name: idx_wasl_items_unit_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_wasl_items_unit_id ON public.wasl_items USING btree (unit_id);


--
-- Name: idx_wasl_items_wasl_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_wasl_items_wasl_id ON public.wasl_items USING btree (wasl_id);


--
-- Name: idx_wasl_return_items_return_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_wasl_return_items_return_id ON public.wasl_return_items USING btree (return_id);


--
-- Name: idx_wasl_return_items_wasl_item_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_wasl_return_items_wasl_item_id ON public.wasl_return_items USING btree (wasl_item_id);


--
-- Name: idx_wasl_returns_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_wasl_returns_created_at ON public.wasl_returns USING btree (created_at DESC);


--
-- Name: idx_wasl_returns_wasl_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_wasl_returns_wasl_id ON public.wasl_returns USING btree (wasl_id);


--
-- Name: idx_wasls_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_wasls_created_at ON public.wasls USING btree (created_at DESC);


--
-- Name: idx_wasls_currency_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_wasls_currency_created ON public.wasls USING btree (currency, created_at DESC);


--
-- Name: idx_wasls_customer; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_wasls_customer ON public.wasls USING btree (customer_id, created_at) WHERE (customer_id IS NOT NULL);


--
-- Name: customer_payments customer_payments_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customer_payments
    ADD CONSTRAINT customer_payments_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.customers(customer_id) ON DELETE RESTRICT;


--
-- Name: product_units product_units_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_units
    ADD CONSTRAINT product_units_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(product_id) ON DELETE CASCADE;


--
-- Name: wasl_items wasl_items_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.wasl_items
    ADD CONSTRAINT wasl_items_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(product_id) ON DELETE SET NULL;


--
-- Name: wasl_items wasl_items_unit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.wasl_items
    ADD CONSTRAINT wasl_items_unit_id_fkey FOREIGN KEY (unit_id) REFERENCES public.product_units(unit_id) ON DELETE SET NULL;


--
-- Name: wasl_items wasl_items_wasl_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.wasl_items
    ADD CONSTRAINT wasl_items_wasl_id_fkey FOREIGN KEY (wasl_id) REFERENCES public.wasls(wasl_id) ON DELETE CASCADE;


--
-- Name: wasl_return_items wasl_return_items_return_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.wasl_return_items
    ADD CONSTRAINT wasl_return_items_return_id_fkey FOREIGN KEY (return_id) REFERENCES public.wasl_returns(return_id) ON DELETE CASCADE;


--
-- Name: wasl_return_items wasl_return_items_wasl_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.wasl_return_items
    ADD CONSTRAINT wasl_return_items_wasl_item_id_fkey FOREIGN KEY (wasl_item_id) REFERENCES public.wasl_items(wasl_item_id) ON DELETE RESTRICT;


--
-- Name: wasl_returns wasl_returns_wasl_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.wasl_returns
    ADD CONSTRAINT wasl_returns_wasl_id_fkey FOREIGN KEY (wasl_id) REFERENCES public.wasls(wasl_id) ON DELETE RESTRICT;


--
-- Name: wasls wasls_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.wasls
    ADD CONSTRAINT wasls_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.customers(customer_id) ON DELETE RESTRICT;


--
-- PostgreSQL database dump complete
--

\unrestrict TaciDmLF7dIJI4YselQtoojbmHkPojRpqif08tBdWrCrzSlIgE1kcugRFdAPDKd

