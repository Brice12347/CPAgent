-- One database per service, so no service can read another service's tables.
CREATE DATABASE cpagent_identity;
CREATE DATABASE cpagent_audit;
CREATE DATABASE cpagent_case;
CREATE DATABASE cpagent_vault;
CREATE DATABASE cpagent_consent;
CREATE DATABASE cpagent_interview;
CREATE DATABASE cpagent_documents;
CREATE DATABASE cpagent_messaging;
