from typing import Any

from httpx import AsyncClient

from src.app.entities.models import LegalEntity

QBXML = """<?xml version="1.0"?>
<QBXML><QBXMLMsgsRs>
  <CompanyQueryRs statusCode="0">
    <CompanyRet><CompanyName>E-Solutions Inc</CompanyName></CompanyRet>
  </CompanyQueryRs>
  <CustomerQueryRs statusCode="0" iteratorRemainingCount="{remaining}">
    <CustomerRet><ListID>80000001</ListID><Name>Harbor Distribution</Name>
      <FullName>Harbor Distribution</FullName><Email>ap@harbor.example</Email></CustomerRet>
  </CustomerQueryRs>
  <InvoiceQueryRs statusCode="0">
    <InvoiceRet><TxnID>1A-1</TxnID><CustomerRef><ListID>80000001</ListID></CustomerRef>
      <TxnDate>2026-09-01</TxnDate><RefNumber>INV-101</RefNumber><DueDate>2026-10-01</DueDate>
      <Subtotal>15000.00</Subtotal><BalanceRemaining>9000.00</BalanceRemaining></InvoiceRet>
  </InvoiceQueryRs>
  <ReceivePaymentQueryRs statusCode="0">
    <ReceivePaymentRet><TxnID>2B-7</TxnID><CustomerRef><ListID>80000001</ListID></CustomerRef>
      <TxnDate>2026-11-05</TxnDate><RefNumber>WIRE-2901</RefNumber><TotalAmount>6000.00</TotalAmount>
      <AppliedToTxnRet><TxnID>1A-1</TxnID><PaymentAmount>6000.00</PaymentAmount></AppliedToTxnRet>
    </ReceivePaymentRet>
  </ReceivePaymentQueryRs>
  <AccountQueryRs statusCode="0">
    <AccountRet><ListID>A1</ListID><FullName>Consulting Revenue</FullName>
      <AccountType>Income</AccountType></AccountRet>
    <AccountRet><ListID>A2</ListID><FullName>Old</FullName><AccountType>NonPosting</AccountType></AccountRet>
  </AccountQueryRs>
</QBXMLMsgsRs></QBXML>"""


async def _post(client: Any, entity: LegalEntity, xml: str) -> Any:
    return await client.post(
        "/api/v1/pod/snapshots/qbxml",
        files={"file": ("export.xml", xml.encode(), "application/xml")},
        data={
            "entity_id": str(entity.id),
            "currency": "USD",
            "basis": "Accrual",
            "as_of": "2026-11-05",
        },
    )


async def test_qbxml_import(pod: AsyncClient, entity: LegalEntity) -> None:
    r = await _post(pod, entity, QBXML.format(remaining=0))
    assert r.status_code == 201, r.text
    snap = r.json()["snapshot"]
    assert snap["source_type"] == "qbxml"
    assert snap["company_name"] == "E-Solutions Inc"
    assert snap["coverage"] == ["customers", "invoices", "payments", "accounts"]
    rows = await pod.get(f"/api/v1/pod/snapshots/{snap['id']}/rows?collection=payments")
    (payment,) = rows.json()["rows"]
    assert payment["reference"] == "WIRE-2901"
    assert payment["allocations"] == [{"invoice_id": "1A-1", "amount": "6000"}]
    accounts = await pod.get(f"/api/v1/pod/snapshots/{snap['id']}/rows?collection=accounts")
    assert [a["name"] for a in accounts.json()["rows"]] == ["Consulting Revenue"]


async def test_incomplete_or_unsafe_exports_are_refused(
    pod: AsyncClient, entity: LegalEntity
) -> None:
    r = await _post(pod, entity, QBXML.format(remaining=12))
    assert r.status_code == 422
    assert "incomplete" in r.json()["detail"]["message"]

    evil = '<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "aaaa">]><QBXML/>'
    r = await _post(pod, entity, evil)
    assert r.status_code == 422

    failed = QBXML.format(remaining=0).replace(
        '<InvoiceQueryRs statusCode="0">', '<InvoiceQueryRs statusCode="3100" statusMessage="bad">'
    )
    r = await _post(pod, entity, failed)
    assert "Invoice query failed" in r.json()["detail"]["message"]


AP_QBXML = """<?xml version="1.0"?>
<QBXML><QBXMLMsgsRs>
  <CompanyQueryRs statusCode="0">
    <CompanyRet><CompanyName>E-Solutions Inc</CompanyName></CompanyRet>
  </CompanyQueryRs>
  <StandardTermsQueryRs statusCode="0">
    <StandardTermsRet><ListID>T30</ListID><Name>Net 30</Name>
      <StdDueDays>30</StdDueDays></StandardTermsRet>
    <StandardTermsRet><ListID>T15</ListID><Name>Net 15</Name>
      <StdDueDays>15</StdDueDays></StandardTermsRet>
  </StandardTermsQueryRs>
  <VendorQueryRs statusCode="0">
    <VendorRet><ListID>V1</ListID><Name>Aarav Mehta</Name><Email>aarav.mehta@example.com</Email>
      <TermsRef><ListID>T30</ListID><FullName>Net 30</FullName></TermsRef></VendorRet>
    <VendorRet><ListID>V2</ListID><Name>Noah Patel</Name><Email>noah@example.com</Email></VendorRet>
  </VendorQueryRs>
  <BillQueryRs statusCode="0">
    <BillRet><TxnID>B-1</TxnID><VendorRef><ListID>V1</ListID></VendorRef>
      <TxnDate>2026-10-20</TxnDate><DueDate>2026-11-19</DueDate><RefNumber>CAND-INV-1048</RefNumber>
      <TermsRef><ListID>T30</ListID></TermsRef><AmountDue>4800.00</AmountDue>
      <OpenAmount>4800.00</OpenAmount><IsPaid>false</IsPaid></BillRet>
    <BillRet><TxnID>B-2</TxnID><VendorRef><ListID>V2</ListID></VendorRef>
      <TxnDate>2026-10-26</TxnDate><RefNumber>INV-1019</RefNumber>
      <TermsRef><ListID>T15</ListID></TermsRef><AmountDue>1900.00</AmountDue>
      <OpenAmount>1000.00</OpenAmount><IsPaid>false</IsPaid></BillRet>
  </BillQueryRs>
  <BillPaymentCheckQueryRs statusCode="0">
    <BillPaymentCheckRet><TxnID>P-1</TxnID><PayeeEntityRef><ListID>V2</ListID></PayeeEntityRef>
      <TxnDate>2026-11-03</TxnDate><RefNumber>CHK-881</RefNumber><Amount>900.00</Amount>
      <AppliedToTxnRet><TxnID>B-2</TxnID><Amount>900.00</Amount></AppliedToTxnRet>
    </BillPaymentCheckRet>
  </BillPaymentCheckQueryRs>
</QBXMLMsgsRs></QBXML>"""


async def test_qbxml_payables(pod: AsyncClient, entity: LegalEntity) -> None:
    """QuickBooks Desktop accounts payable: candidates, their bills with terms, and what
    was paid against them."""
    r = await _post(pod, entity, AP_QBXML)
    assert r.status_code == 201, r.text
    snap = r.json()["snapshot"]
    assert snap["coverage"] == ["vendors", "bills", "bill_payments"]
    base = f"/api/v1/pod/snapshots/{snap['id']}/rows?collection="
    vendors = {v["id"]: v for v in (await pod.get(base + "vendors")).json()["rows"]}
    assert (vendors["V1"]["terms"], vendors["V1"]["terms_days"]) == ("Net 30", 30)
    assert vendors["V2"]["terms"] is None
    bills = {b["number"]: b for b in (await pod.get(base + "bills")).json()["rows"]}
    assert bills["CAND-INV-1048"]["terms_days"] == 30
    assert bills["INV-1019"]["balance"] == "1000"
    assert bills["INV-1019"]["due_date"] is None  # computed from the terms, not invented here
    (payment,) = (await pod.get(base + "bill_payments")).json()["rows"]
    assert payment["applied"] == [{"bill_id": "B-2", "amount": "900"}]
