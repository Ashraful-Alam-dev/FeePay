import { parseProof } from './proof.reader';

describe('parseProof', () => {
  it('reads a bKash screenshot', () => {
    expect(
      parseProof(
        'bKash\nSend Money Successful\nAmount: Tk 1,300.50\nTrxID: clk7q2m9xa',
      ),
    ).toMatchObject({
      trxId: 'CLK7Q2M9XA',
      amount: '1300.50',
      method: 'bkash',
    });
  });
  it('reads a Nagad screenshot', () => {
    expect(
      parseProof('Nagad\nTotal ৳ 500\nTransaction ID: 7AB12CD34E'),
    ).toMatchObject({ trxId: '7AB12CD34E', amount: '500', method: 'nagad' });
  });
  it('returns nulls when fields are missing', () => {
    expect(parseProof('hello world')).toMatchObject({
      trxId: null,
      amount: null,
      method: 'bank',
    });
  });
});

describe('parseProof on real bKash layouts', () => {
  // What Tesseract reads from a bKash "Send Money" screen (two columns, ৳ read as $).
  const bkash = `Your Send Money is successful ©
01770111490
Time Transaction ID
1:05pm 26/12/25 CLQ2HMI3MU IT
Total New Balance
$310.00 *xkxxksxk (©
$300.00 + $10.00
Reference
bKash Reward Points`;

  it('takes the TrxID from the row under its label and the amount without the charge', () => {
    expect(parseProof(bkash)).toMatchObject({
      trxId: 'CLQ2HMI3MU',
      amount: '300.00',
      method: 'bkash',
    });
  });

  it('uses the total to undo a ৳ read as a digit', () => {
    const misread = bkash.replace('$300.00 + $10.00', '5300.00 + 510.00');
    expect(parseProof(misread).amount).toBe('300.00');
  });

  it('falls back to the total when there is no breakdown', () => {
    const noFee = bkash.replace('$300.00 + $10.00\n', '');
    expect(parseProof(noFee).amount).toBe('310.00');
  });

  it('never takes a phone number as the TrxID', () => {
    expect(parseProof('bKash\nTransaction ID\n01770111490').trxId).toBeNull();
  });
});
