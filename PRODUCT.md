# WhatsDash
<!-- uizze:product-schema 1 -->

## Platform
web

## Stack
Delegated by the user: Bun, SQLite, and a dedicated UI library in a local browser application.

## Users
The Mac owner managing customer support conversations in their existing WhatsApp history.

## Product Purpose
Turn local WhatsApp history into a customer-support CRM with conversation triage, customer context, notes, and follow-up dates.

## Operating Context
Runs locally on macOS. Local verification was chosen over Docker staging. wacrawl imports the installed WhatsApp Desktop databases into a separate archive.

## Capabilities and Constraints
Read-only WhatsApp history; CRM edits persist separately. Open, pending, and resolved support statuses. Reply handoff to WhatsApp, not sending through the archive. No existing interface or brand assets.
