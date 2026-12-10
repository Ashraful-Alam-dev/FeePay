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
