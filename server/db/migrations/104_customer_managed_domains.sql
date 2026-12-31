create table if not exists customer_managed_certificates (
    enrollment_rid text not null,
    rid text not null,
    common_name text not null,
    subject_alternative_names jsonb not null default '[]',
    signing_request text not null,
    private_key_ciphertext text not null,
    signed_certificate text,
    status text not null default 'PENDING_SIGNED_CERTIFICATE',
    expires_at timestamptz,
    created_at timestamptz not null default now(),
    primary key (enrollment_rid, rid)
);
create table if not exists customer_managed_domains (
    enrollment_rid text not null,
    name text not null,
    certificate_rid text,
    setup_status text not null default 'REQUIRED',
    created_at timestamptz not null default now(),
    primary key (enrollment_rid, name),
    foreign key (enrollment_rid, certificate_rid) references customer_managed_certificates (enrollment_rid, rid)
);
