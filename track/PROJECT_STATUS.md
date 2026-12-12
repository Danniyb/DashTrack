# PROJECT STATUS (as of Dec 12, 2026)

## Goal
Full senior project documentation (Chapters 1, 2, 3, final report) for the system, plus a working system for the week 16 defense.

## Done
- Chapter 1: done (30 changes for distributor/Dashen/FSR). Not re-checked paragraph by paragraph.
- Chapter 2: about 60%.
  - Done: 2.1, 2.2, Players table, business rules BR-01..BR-19, FR-01..FR-49, NFR-01..NFR-20, actors table, Figure 2.10 caption.
  - Not done: use case descriptions (33), updated use case PlantUML (5 actors, 9 modules, UC-29..UC-33), sequence/activity/state/class/ER/navigation diagrams, UI prototypes, traceability.
- Chapter 3: about 45%. Text already delivered in chat for 3.1 to 3.6 (3-tier architecture, patterns MVC/Chain of Responsibility/Singleton/Outbox, subsystems SS-01..SS-13).
  - In progress: 3.7 Component Diagram (13 components, 13 interfaces; one diagram is unreadable; split into Figure A business interfaces and Figure B shared interfaces IAccessControl/IAudit/IDataAccess, plus interface table).
  - Not started: 3.8 Deployment, 3.9 Persistent Data, 3.10 Detailed DB Design, 3.11 Access Control and Security, 3.12 Global Software Control, 3.13 Boundary Conditions, summary.
- Code project: runs on my Mac. It lacks the FSR role, feedback, FSR trip plans and agent trip editing (documented design only). Never mention it in the paper.

## On hold
Gantt chart (needs Semester II dates and Week 16 confirmation), system admin role, audit of Chapters 1/2, AI-use declaration page, defense prep.

## Code run commands (Mac)
cd ~/Downloads && unzip Route_Sales_Cash_Reconciliation_Code.zip && cd dashtrack
docker compose up -d
Terminal 1: cd backend && cp .env.example .env && npm install && npm run db:migrate && npm run db:seed && npm run dev
Terminal 2: cd frontend && npm install && npm run dev
Open http://localhost:5173. Password password123; users cashier1, agent1, warehouse1, mgmt1.
Stop: Ctrl+C in both, then docker compose down.