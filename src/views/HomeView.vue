<script setup lang="ts">
import { RouterLink } from 'vue-router'
import EmptyState from '@/components/EmptyState.vue'
import LoadingState from '@/components/LoadingState.vue'
import PageCard from '@/components/PageCard.vue'
import TaxEstimateCard from '@/components/TaxEstimateCard.vue'
import { usePwaInstall } from '@/composables/usePwaInstall'
import { useIncomeStore } from '@/stores/income'

const { canInstall, install } = usePwaInstall()
const incomeStore = useIncomeStore()
</script>

<template>
  <div class="home">
    <PageCard eyebrow="Declaração de 2027 · ano-calendário 2026" title="Seu resultado">
      <!-- Until the saved declaration is loaded there is nothing to say: no "nothing yet" for someone
           who has data, and the sync banner explains a failed load. -->
      <LoadingState v-if="incomeStore.loading" message="Carregando seus rendimentos…" />
      <EmptyState
        v-else-if="incomeStore.loaded && !incomeStore.registrations.length"
        icon="income"
        title="Nenhum rendimento lançado"
        text="Lance o que você recebe por mês em cada fonte para ver se vai restituir ou pagar imposto."
      >
        <RouterLink class="button" :to="{ name: 'income' }"> Lançar meus rendimentos </RouterLink>
      </EmptyState>
      <!-- RF-14: one signed value, where it comes from and the status, all from the engine. -->
      <TaxEstimateCard
        v-else-if="incomeStore.loaded"
        :estimate="incomeStore.taxEstimate"
        :payroll="incomeStore.payroll"
        :pending="incomeStore.estimateStatus"
      />
      <button v-if="canInstall" class="button secondary" type="button" @click="install">
        Instalar o app
      </button>
    </PageCard>
  </div>
</template>

<style scoped>
.home {
  display: grid;
  justify-items: center;
  gap: 1rem;
  width: 100%;
  max-width: 56rem;
}
</style>
