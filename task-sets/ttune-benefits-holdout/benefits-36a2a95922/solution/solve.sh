#!/bin/bash
# The reference answer, for Harbor's Oracle agent. It never enters the agent's image.
cat > /app/answer.json <<'EOF'
{
  "eitc": {
    "annual_amount": 2639.99,
    "eligible": true
  },
  "explanation": "Reference answer.",
  "medicaid": {
    "eligible_members": [
      "Grace",
      "Ahmed",
      "Tomas"
    ],
    "unknown_members": []
  },
  "missing_information": [
    {
      "document": "lease_rent_page",
      "member": null
    }
  ],
  "snap": {
    "eligible": true,
    "monthly_benefit": 0
  },
  "wic": {
    "eligible_members": [
      "Tomas"
    ],
    "unknown_members": []
  }
}
EOF
