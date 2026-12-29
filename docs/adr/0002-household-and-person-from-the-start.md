# 0002. Household and Person from the start

**Status:** Accepted

Orbit begins with one Person, but others may join, some living elsewhere. Adding ownership to existing
records later is expensive, so the first version includes it:

- Every Item and Routine belongs to one Household. A Person can belong to several.
- Every recorded action names the Person who did it.
- Devices, sign-ins and notification settings belong to a Person.
- Sign-in identifies a Person **within Orbit**. Being on the private network is not an identity.

Invitations, permissions, private Items and assigning things to people were deferred. They are decided in
ADR-0010. Until each is built, everyone in a Household sees everything in it.

## Consequences

- Every query is limited to a Household the signed-in Person belongs to, and is tested with two.
- The first Person and Household are created by a one-time setup step.
- How a Person proves who they are can change without touching household records.
