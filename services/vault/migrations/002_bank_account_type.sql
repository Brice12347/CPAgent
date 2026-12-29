-- Checking or savings: Form 1040 line 35c, needed with the routing and account numbers.
ALTER TABLE identifiers DROP CONSTRAINT identifiers_kind_check;
ALTER TABLE identifiers ADD CONSTRAINT identifiers_kind_check
  CHECK (kind IN ('ssn', 'itin', 'bank_account', 'bank_routing', 'bank_account_type', 'date_of_birth'));
