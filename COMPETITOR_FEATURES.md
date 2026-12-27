# Competitor features and what we built

Checked 26 December 2026 against public vendor pages. "Not stated" means the page
we read does not mention it, not that the product lacks it.

| Feature | Fedena | MyClassboard | Edunext | Us, before | Us, now |
|---|---|---|---|---|---|
| Admission enquiries | Yes | Yes | Yes | No | **Built** |
| Certificates / TC | Yes | Named only | TCs mentioned | No | **Built** |
| Library | Yes | Not stated | Yes | No | **Built** |
| Visitors / gate pass | Both | Visitors | Visitors | No | **Built, both** |
| Fee reminders | Partly (SMS/email reminders) | Not stated | Not stated | In-app alerts only | **Built, in-app and push** |
| Teacher substitution | Not stated | Not stated | Not stated | No | **Built** |
| WhatsApp | Not stated | Yes | Yes | No | **Built with MSG91**, for fee reminders; also SMS |
| Payroll | Yes | Yes | Yes | No | Needs your pay rules |
| Online payment | Yes | Yes | Yes | No | **Built with Razorpay**, into each school's own account |
| Inventory | Yes | Not stated | Yes | No | Not started |
| Hostel | Yes | Yes | Not stated | No | Not started |
| ID cards | Yes | Not stated | Not stated | No | Not started |

Teachmint and Entab are missing because their pages gave us no module list to
read. Substitution is offered by NextERP and OpenEduCat.

Sources: [Fedena](https://fedena.com/feature-tour) ·
[Fedena add-ons](https://fedena.com/feature-tour/addon-modules) ·
[Fedena ultimate](https://fedena.com/feature-tour/ultimate-modules) ·
[MyClassboard](https://www.myclassboard.com/) ·
[Edunext](https://www.edunexttechnologies.com/) ·
[NextERP timetable](https://helpcenter.nexterp.in/helpcenter/category/timetable) ·
[OpenEduCat timetable](https://openeducat.org/pt-BR/solutions/timetable-management-system/)

## What each new module does

| Module | Who can use it | Worth knowing |
|---|---|---|
| Admissions | Admins, HR | Admitting creates the student. The parent login is still added from Students. |
| Certificates | Admins, HR | Numbered per type and year. A transfer certificate marks the student as left; cancelling it reverses that. |
| Front desk | Admins, HR | A gate pass notifies the parents and flags a collector who is not a guardian on record. |
| Substitutions | Admins, HR, academic staff | Lists periods of teachers on approved leave or marked absent, and only offers teachers who are free. Teachers see their own duties. |
| Library | Admins, academic staff | Fines are recorded on the loan, not added to the student's fees. |
| Fee reminders | Admins, finance | At most one per student in 24 hours. WhatsApp and SMS can be added, and reach parents without a login. |
| Online payments | Parents pay; finance sees the list; admins connect Razorpay | Money that cannot be applied, such as when cash was taken meanwhile, waits in the list for someone to refund it. |
| Plan and billing | School admins | The school's plan, its use of it, and paying for the next period. |
| Schools and plans | Super admin | Add a school with its first admin and a trial, define plans, set a plan by hand. |

Check the transfer certificate wording against your board's format before using
it: we could not confirm the official CBSE field list.
