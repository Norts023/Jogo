import { NotFoundException, UnprocessableEntityException, Injectable } from '@nestjs/common';
import { Db } from '../db/db.module';
import { loadBalance } from '../config/balance';
import { creditMoney, lockCompany } from '../economy/economy';
import { settleCompany } from '../economy/settlement';
import { loanTerms, Rating } from './finance.math';

@Injectable()
export class FinanceService {
  constructor(private readonly db: Db) {}

  /** Rating, limite, empréstimos, cobrança e relatório dos últimos 30 dias. Liquida antes de responder. */
  async overview(userId: string, companyId: string) {
    return this.db.withTransaction(async (client) => {
      await lockCompany(client, userId, companyId);
      await settleCompany(client, companyId);
      const cfg = loadBalance().financas;

      const co = await client.query<{ money: number; rating: string | null }>(
        'SELECT money_cents AS money, credit_rating AS rating FROM companies WHERE id = $1',
        [companyId],
      );
      const rating = (co.rows[0].rating ?? 'C') as Rating;
      const limit = cfg.limitePorRatingCents[rating];

      const loans = await client.query(
        `SELECT id, principal_cents, rate_bp, installments, total_cents, installment_cents, last_installment_cents,
                scheduled, balance_cents, overdue_cents, missed_periods, defaulted, status, next_due_at
           FROM loans WHERE company_id = $1 ORDER BY created_at DESC, id LIMIT 50`,
        [companyId],
      );
      const exposure = loans.rows.filter((l) => l.status === 'ativo').reduce((s, l) => s + Number(l.balance_cents), 0);

      const byKind = await client.query<{ kind: string; total: number }>(
        `SELECT kind, SUM(amount_cents)::bigint AS total FROM transactions_ledger
          WHERE company_id = $1 AND created_at > now() - interval '30 days'
          GROUP BY kind ORDER BY kind`,
        [companyId],
      );
      const kinds = byKind.rows.map((r) => ({ kind: r.kind, totalCents: Number(r.total) }));

      return {
        rating,
        moneyCents: Number(co.rows[0].money),
        limitCents: limit,
        exposureCents: exposure,
        availableCents: Math.max(0, limit - exposure),
        rates: {
          taxaPorParcelaBp: cfg.taxaJurosPorParcelaBp[rating as keyof typeof cfg.taxaJurosPorParcelaBp] ?? null,
          parcelasMinimas: cfg.parcelasMinimas,
          parcelasMaximas: cfg.parcelasMaximas,
          valorMinimoCents: cfg.valorMinimoEmprestimoCents,
          periodoHoras: cfg.periodoParcelaHoras,
        },
        loans: loans.rows.map((l) => ({
          id: l.id,
          principalCents: Number(l.principal_cents),
          rateBp: l.rate_bp,
          installments: l.installments,
          totalCents: Number(l.total_cents),
          installmentCents: Number(l.installment_cents),
          lastInstallmentCents: Number(l.last_installment_cents),
          scheduled: l.scheduled,
          balanceCents: Number(l.balance_cents),
          overdueCents: Number(l.overdue_cents),
          missedPeriods: l.missed_periods,
          defaulted: l.defaulted,
          status: l.status,
          nextDueAt: new Date(l.next_due_at).toISOString(),
        })),
        report: {
          days: 30,
          incomeCents: kinds.filter((k) => k.totalCents > 0).reduce((s, k) => s + k.totalCents, 0),
          expenseCents: kinds.filter((k) => k.totalCents < 0).reduce((s, k) => s + k.totalCents, 0),
          byKind: kinds,
        },
      };
    });
  }

  /** Contrata empréstimo. Juros e parcelas ficam fixos no contrato; o crédito entra no caixa pelo ledger. */
  async take(userId: string, companyId: string, amountCents: number, installments: number) {
    return this.db.withTransaction(async (client) => {
      await lockCompany(client, userId, companyId);
      await settleCompany(client, companyId);
      const cfg = loadBalance().financas;

      const co = await client.query<{ rating: string | null }>('SELECT credit_rating AS rating FROM companies WHERE id = $1', [companyId]);
      if (!co.rows[0]) throw new NotFoundException('Empresa não encontrada');
      const rating = (co.rows[0].rating ?? 'C') as Rating;
      const rate = cfg.taxaJurosPorParcelaBp[rating as keyof typeof cfg.taxaJurosPorParcelaBp];
      if (rate === undefined) throw new UnprocessableEntityException('Sem crédito disponível para o seu rating');

      if (amountCents < cfg.valorMinimoEmprestimoCents) {
        throw new UnprocessableEntityException(`Valor mínimo do empréstimo é ${cfg.valorMinimoEmprestimoCents} centavos`);
      }
      if (installments < cfg.parcelasMinimas || installments > cfg.parcelasMaximas) {
        throw new UnprocessableEntityException(`Parcelas entre ${cfg.parcelasMinimas} e ${cfg.parcelasMaximas}`);
      }

      const terms = loanTerms(amountCents, rate, installments);
      const { rows: ex } = await client.query<{ exposure: number }>(
        `SELECT COALESCE(SUM(balance_cents), 0)::bigint AS exposure FROM loans WHERE company_id = $1 AND status = 'ativo'`,
        [companyId],
      );
      const limit = cfg.limitePorRatingCents[rating];
      const available = Math.max(0, limit - Number(ex[0].exposure));
      if (terms.total > available) {
        throw new UnprocessableEntityException(`Limite disponível para o seu rating: ${available} centavos`);
      }

      await creditMoney(client, companyId, amountCents, 'emprestimo_recebido', { parcelas: installments });
      const { rows } = await client.query<{ id: string; next_due_at: Date }>(
        `INSERT INTO loans (company_id, principal_cents, rate_bp, installments, total_cents, installment_cents,
                            last_installment_cents, balance_cents, next_due_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $5, now() + make_interval(hours => $8))
         RETURNING id, next_due_at`,
        [companyId, amountCents, rate, installments, terms.total, terms.installment, terms.last, cfg.periodoParcelaHoras],
      );
      return {
        id: rows[0].id,
        principalCents: amountCents,
        totalCents: terms.total,
        installments,
        installmentCents: terms.installment,
        lastInstallmentCents: terms.last,
        nextDueAt: rows[0].next_due_at.toISOString(),
      };
    });
  }
}
