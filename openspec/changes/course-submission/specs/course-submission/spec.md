## ADDED Requirements

### Requirement: Offline report
The course package SHALL include a PDF with a contents page and 16 chapters within 40 pages.

#### Scenario: Review without network access
- **WHEN** a reviewer opens the PDF offline
- **THEN** UML views and at least three decision cases are readable in the report

### Requirement: Contribution accounting
The workbook SHALL check agent and overall contributions independently.

#### Scenario: Incomplete allocation
- **WHEN** a member's share is missing in one column
- **THEN** the column indicates incomplete data even if the other entries total 100%
